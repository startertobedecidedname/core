// send(): the single entry point (ARCHITECTURE §10). It runs inside the caller's withBusiness()
// transaction and either refuses the send (logged) or queues it:
// 1. checks the event's values (every declared value, a string, within its rules; nothing else);
// 2. plans the channels: the order (the default, or the caller's), keeping each channel the
//    recipient has an address for, the event has a template for, and consent allows;
// 3. with no channel left, refuses and logs the refusal (hashed recipient, codes only);
// 4. otherwise writes a `notifications` row (addresses and values in plaintext until the
//    notification is final, read only by the worker) and enqueues its id through the outbox, in
//    the same transaction: the job exists exactly when the caller's write commits (§11).
// A repeated `key` adds nothing and returns the first notification.
import { sql } from 'drizzle-orm';
import type { TenantContext } from '@platform/db';
import { isSupportedLocale, type Locale } from '@platform/i18n';
import { QUEUES, assertJobKey, enqueueJob } from '@platform/jobs';
import {
  ADDRESS_KIND,
  DEFAULT_CHANNEL_ORDER,
  isChannel,
  type Channel,
  type Purpose,
} from './channels.js';
import { consentAllows } from './consent.js';
import { EVENTS, isEventName, templatesFor, type EventName, type ValuesOf } from './events.js';
import {
  InvalidRecipientError,
  normaliseAddress,
  type Recipient,
  type RecipientHashKey,
} from './recipient.js';

export interface SendRequest<E extends EventName> {
  readonly event: E;
  readonly recipient: Recipient;
  readonly locale: Locale;
  readonly values: ValuesOf<E>;
  /** Makes the send unique in the business, such as `order:<id>:accepted`. Ids and codes only. */
  readonly key: string;
  /** The channel order; default DEFAULT_CHANNEL_ORDER. */
  readonly channelOrder?: readonly Channel[];
}

export type SendResult =
  | { readonly status: 'queued'; readonly notificationId: string; readonly created: boolean }
  | { readonly status: 'refused'; readonly reason: 'no_consent' | 'no_channel' };

/** The values were refused. The message names the value, never its text. */
export class InvalidValuesError extends Error {
  override readonly name = 'InvalidValuesError';
  readonly code = 'invalid_values';
}

// Control characters (and the Unicode line separators). A multi-line value may hold line breaks
// and tabs.
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const invalidText = (value: string, multiline: boolean): boolean =>
  CONTROL.test(multiline ? value.replace(/[\n\t]/g, '') : value);

function checkValues(event: EventName, values: unknown): Record<string, string> {
  const rules: Readonly<Record<string, { maxLength: number; multiline: boolean }>> =
    EVENTS[event].values;
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new InvalidValuesError(`${event}: values must be an object`);
  }
  const given = Object.keys(values).sort();
  const expected = Object.keys(rules).sort();
  if (given.join() !== expected.join()) {
    throw new InvalidValuesError(`${event}: values must be exactly ${expected.join(', ')}`);
  }
  const out: Record<string, string> = {};
  for (const name of expected) {
    const value: unknown = (values as Record<string, unknown>)[name];
    const rule = rules[name];
    if (rule === undefined) throw new InvalidValuesError(`${event}: ${name} is not a value`);
    const ok =
      typeof value === 'string' &&
      value.trim() !== '' &&
      value.length <= rule.maxLength &&
      !invalidText(value, rule.multiline);
    if (!ok) throw new InvalidValuesError(`${event}: ${name} is not a valid value`);
    out[name] = value;
  }
  return out;
}

// A text[] built from one JSON parameter (a list would be spread into separate parameters).
const textArray = (items: readonly string[]) =>
  sql`array(select jsonb_array_elements_text(${JSON.stringify(items)}::jsonb))`;

interface PlannedChannel {
  readonly channel: Channel;
  readonly hash: string;
}

async function logRefusal(
  ctx: TenantContext,
  event: EventName,
  channel: Channel | null,
  hash: string | null,
  code: 'no_consent' | 'no_channel',
): Promise<void> {
  await ctx.tx.execute(sql`
    insert into notification_log (business_id, event, channel, recipient_hash, status, attempt,
                                  error_code)
    values (${ctx.businessId}, ${event}, ${channel}, ${hash}, 'refused', 0, ${code})`);
}

/**
 * Sends `event` to `recipient`, inside `ctx`'s transaction: refused (and logged) or queued. Throws
 * for a request that is malformed (an unknown event, an invalid address, invalid values).
 */
export async function send<E extends EventName>(
  ctx: TenantContext,
  hashKey: RecipientHashKey,
  request: SendRequest<E>,
): Promise<SendResult> {
  const { event } = request;
  if (!isEventName(event)) throw new TypeError('send: unknown event');
  if (!isSupportedLocale(request.locale)) throw new TypeError('send: unsupported locale');
  const key = assertJobKey(request.key);
  const values = checkValues(event, request.values);
  const order = request.channelOrder ?? DEFAULT_CHANNEL_ORDER;
  if (order.length === 0 || !order.every(isChannel) || new Set(order).size !== order.length) {
    throw new TypeError('send: the channel order lists each channel at most once');
  }

  // The recipient's addresses, normalised (each is checked even if no channel uses it).
  const addresses: { email?: string; phone?: string } = {};
  if (request.recipient.email !== undefined) {
    addresses.email = normaliseAddress('email', request.recipient.email);
  }
  if (request.recipient.phone !== undefined) {
    addresses.phone = normaliseAddress('phone', request.recipient.phone);
  }
  if (addresses.email === undefined && addresses.phone === undefined) {
    throw new InvalidRecipientError('no_address');
  }

  const purpose: Purpose = EVENTS[event].purpose;
  const planned: PlannedChannel[] = [];
  const refused: PlannedChannel[] = [];
  for (const channel of order) {
    const kind = ADDRESS_KIND[channel];
    const address = addresses[kind];
    if (address === undefined || templatesFor(event, channel) === undefined) continue;
    const hash = hashKey.hash(ctx.businessId, kind, address);
    const target = (await consentAllows(ctx, channel, hash, purpose)) ? planned : refused;
    target.push({ channel, hash });
  }

  if (planned.length === 0) {
    if (refused.length === 0) {
      await logRefusal(ctx, event, null, null, 'no_channel');
      return { status: 'refused', reason: 'no_channel' };
    }
    for (const r of refused) await logRefusal(ctx, event, r.channel, r.hash, 'no_consent');
    return { status: 'refused', reason: 'no_consent' };
  }

  const channels = planned.map((p) => p.channel);
  const hashes = planned.map((p) => p.hash);
  // Only the addresses a planned channel uses are kept.
  const kept: Record<string, string> = {};
  for (const channel of channels) {
    const kind = ADDRESS_KIND[channel];
    const address = addresses[kind];
    if (address !== undefined) kept[kind] = address;
  }
  const inserted = await ctx.tx.execute<{ id: string }>(sql`
    insert into notifications (business_id, key, event, purpose, locale, channels,
                               recipient_hashes, recipient, "values")
    values (${ctx.businessId}, ${key}, ${event}, ${purpose}, ${request.locale},
            ${textArray(channels)}, ${textArray(hashes)}, ${JSON.stringify(kept)}::jsonb,
            ${JSON.stringify(values)}::jsonb)
    on conflict (business_id, key) do nothing
    returning id`);
  const created = inserted.rows[0];
  if (created === undefined) {
    const { rows } = await ctx.tx.execute<{ id: string }>(sql`
      select id from notifications where business_id = ${ctx.businessId} and key = ${key}`);
    const existing = rows[0];
    if (existing === undefined) throw new Error('send: the existing notification is not visible');
    return { status: 'queued', notificationId: existing.id, created: false };
  }
  await enqueueJob(
    ctx,
    QUEUES.notification,
    { notificationId: created.id },
    { key: `notification:${created.id}` },
  );
  return { status: 'queued', notificationId: created.id, created: true };
}
