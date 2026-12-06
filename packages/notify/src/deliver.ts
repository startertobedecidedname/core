// Delivery: the worker's handler for the notify.deliver queue (ARCHITECTURE §10, §11). It runs as
// app_platform, inside the notification's business (withBusiness), and for the channel the
// notification is on:
// 1. reads the row and checks consent again (a withdrawal since send() takes effect now);
// 2. renders the message from the catalogue and hands it to the channel's adapter, outside any
//    transaction (an HTTPS call), with an idempotency key per notification and channel;
// 3. records the outcome in a new transaction, on the row it locks, only if no other run has moved
//    the notification on meanwhile; every attempt, refusal and skip is a notification_log row.
// A retryable failure is retried with the queue's back-off (the handler throws) until the channel
// has had ATTEMPTS_PER_CHANNEL attempts; then, or at once for a permanent failure, the next
// channel in the notification's order is tried in the same run. When a notification is sent, or
// every channel has failed, it is final and its plaintext addresses and values are cleared.
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { schema, withBusiness, type Database, type TenantContext } from '@platform/db';
import { isSupportedLocale } from '@platform/i18n';
import { QUEUES, type BusinessJob, type NotificationPayload } from '@platform/jobs';
import type pg from 'pg';
import { ADDRESS_KIND, ATTEMPTS_PER_CHANNEL, isChannel, type Channel } from './channels.js';
import { consentAllows } from './consent.js';
import { isEventName } from './events.js';
import { render, RenderedMessage } from './render.js';

/**
 * Why a delivery failed, as a code. Only codes are logged and stored (never a provider's message,
 * which may quote the address).
 */
export type DeliveryErrorCode =
  | 'rate_limited'
  | 'provider_unavailable'
  | 'conflict'
  | 'network'
  | 'timeout'
  | 'auth'
  | 'rejected'
  | 'wrong_channel'
  | 'adapter_error';

export type DeliveryOutcome =
  | { readonly ok: true; readonly providerRef?: string }
  | { readonly ok: false; readonly retryable: boolean; readonly code: DeliveryErrorCode };

export interface DeliveryOptions {
  /** Unique per notification and channel: a provider that supports it sends a repeat once. */
  readonly idempotencyKey: string;
  /** Aborts when the job times out or the worker stops. */
  readonly signal: AbortSignal;
}

/** A channel's adapter. It takes only a RenderedMessage, and never throws for a provider error. */
export interface ChannelAdapter {
  deliver(
    message: RenderedMessage,
    address: string,
    options: DeliveryOptions,
  ): Promise<DeliveryOutcome>;
}

export type ChannelAdapters = Readonly<Partial<Record<Channel, ChannelAdapter>>>;

/** What a failed run stores on the job: its name and code only (the worker keeps nothing else). */
export class NotificationDeliveryError extends Error {
  override readonly name = 'NotificationDeliveryError';
  readonly code: string;
  constructor(code: string) {
    super(`notification delivery failed: ${code}`);
    this.code = code;
  }
}

export interface NotificationHandlerDeps {
  /** app_platform. */
  readonly pool: pg.Pool;
  readonly channels: ChannelAdapters;
  /** The queue's retry limit (default: the notify.deliver queue's). */
  readonly retryLimit?: number;
}

/** A row's state when a run read it: the run records its outcome only if it is still this. */
interface Current {
  readonly id: string;
  readonly event: string;
  readonly locale: string;
  readonly channels: readonly string[];
  readonly hash: string;
  readonly step: number;
  readonly attempt: number;
  readonly channel: Channel;
  readonly address: string | undefined;
  readonly values: Readonly<Record<string, string>>;
  readonly allowed: boolean;
}

type LogStatus = 'sent' | 'failed' | 'refused' | 'skipped';

type Attempted =
  | { readonly ok: true; readonly providerRef?: string }
  | { readonly ok: false; readonly retryable: boolean; readonly code: string; log: LogStatus };

const PROVIDER_REF = /^[A-Za-z0-9_.:-]{1,128}$/;

async function readCurrent(ctx: TenantContext, id: string): Promise<Current | undefined> {
  const n = schema.notifications;
  const [row] = await ctx.tx
    .select({
      event: n.event,
      purpose: n.purpose,
      locale: n.locale,
      channels: n.channels,
      hashes: n.recipientHashes,
      step: n.step,
      attempt: n.attempt,
      status: n.status,
      recipient: n.recipient,
      values: n.values,
    })
    .from(n)
    .where(and(eq(n.businessId, ctx.businessId), eq(n.id, id)));
  if (row === undefined || row.status !== 'pending') return undefined;
  const channel = row.channels[row.step];
  const hash = row.hashes[row.step];
  if (!isChannel(channel) || hash === undefined) {
    throw new NotificationDeliveryError('invalid_row');
  }
  if (row.purpose !== 'transactional' && row.purpose !== 'marketing') {
    throw new NotificationDeliveryError('invalid_row');
  }
  const recipient = (row.recipient ?? {}) as Record<string, unknown>;
  const address = recipient[ADDRESS_KIND[channel]];
  return {
    id,
    event: row.event,
    locale: row.locale,
    channels: row.channels,
    hash,
    step: row.step,
    attempt: row.attempt,
    channel,
    address: typeof address === 'string' ? address : undefined,
    values: (row.values ?? {}) as Record<string, string>,
    allowed: await consentAllows(ctx, channel, hash, row.purpose),
  };
}

async function attempt(
  current: Current,
  channels: ChannelAdapters,
  signal: AbortSignal,
): Promise<Attempted> {
  if (!current.allowed) return { ok: false, retryable: false, code: 'no_consent', log: 'refused' };
  const adapter = channels[current.channel];
  if (adapter === undefined) {
    return { ok: false, retryable: false, code: 'channel_unavailable', log: 'skipped' };
  }
  if (current.address === undefined) {
    return { ok: false, retryable: false, code: 'no_address', log: 'failed' };
  }
  let message: RenderedMessage;
  try {
    if (!isEventName(current.event) || !isSupportedLocale(current.locale)) {
      throw new Error('unknown event or locale');
    }
    message = await render(current.event, current.channel, current.locale, current.values);
  } catch {
    return { ok: false, retryable: false, code: 'render_failed', log: 'failed' };
  }
  let outcome: DeliveryOutcome;
  try {
    outcome = await adapter.deliver(message, current.address, {
      idempotencyKey: `notification/${current.id}/${String(current.step)}`,
      signal,
    });
  } catch {
    // An adapter maps provider errors itself; a throw is a bug in it, or an abort. Try again.
    outcome = { ok: false, retryable: true, code: 'adapter_error' };
  }
  return outcome.ok ? outcome : { ...outcome, log: 'failed' };
}

type Next = 'done' | 'next_channel' | { retry: string };

async function record(
  db: Database,
  businessId: string,
  current: Current,
  outcome: Attempted,
  mayRetry: boolean,
): Promise<Next> {
  return withBusiness(db, businessId, async (ctx) => {
    const n = schema.notifications;
    const [row] = await ctx.tx
      .select({ status: n.status, step: n.step, attempt: n.attempt })
      .from(n)
      .where(and(eq(n.businessId, ctx.businessId), eq(n.id, current.id)))
      .for('update');
    // Another run (a retry running beside a timed-out one) got here first.
    if (row?.status !== 'pending' || row.step !== current.step || row.attempt !== current.attempt) {
      return 'done';
    }
    const attemptNo = current.attempt + 1;
    const log = (status: LogStatus, code: string | null, providerRef: string | null) =>
      ctx.tx.execute(sql`
        insert into notification_log (business_id, notification_id, event, channel,
                                      recipient_hash, status, attempt, error_code, provider_ref)
        values (${ctx.businessId}, ${current.id}, ${current.event}, ${current.channel},
                ${current.hash}, ${status}, ${attemptNo}, ${code}, ${providerRef})`);
    const finish = (status: 'sent' | 'failed') =>
      ctx.tx
        .update(n)
        .set({ status, recipient: null, values: null, finishedAt: sql`now()` })
        .where(and(eq(n.businessId, ctx.businessId), eq(n.id, current.id)));

    if (outcome.ok) {
      const ref = outcome.providerRef;
      await log('sent', null, ref !== undefined && PROVIDER_REF.test(ref) ? ref : null);
      await finish('sent');
      return 'done';
    }
    await log(outcome.log, outcome.code, null);
    if (outcome.retryable && attemptNo < ATTEMPTS_PER_CHANNEL && mayRetry) {
      await ctx.tx
        .update(n)
        .set({ attempt: attemptNo })
        .where(and(eq(n.businessId, ctx.businessId), eq(n.id, current.id)));
      return { retry: outcome.code };
    }
    if (current.step + 1 < current.channels.length) {
      await ctx.tx
        .update(n)
        .set({ step: current.step + 1, attempt: 0 })
        .where(and(eq(n.businessId, ctx.businessId), eq(n.id, current.id)));
      return 'next_channel';
    }
    await finish('failed');
    return 'done';
  });
}

/** The handler for QUEUES.notification. Idempotent: a job for a final notification does nothing. */
export function createNotificationHandler(
  deps: NotificationHandlerDeps,
): (job: BusinessJob<NotificationPayload>) => Promise<void> {
  const db = drizzle({ client: deps.pool }) as unknown as Database;
  const retryLimit = deps.retryLimit ?? QUEUES.notification.retry.retryLimit;
  return async (job) => {
    const id = job.payload.notificationId;
    for (;;) {
      const current = await withBusiness(db, job.businessId, (ctx) => readCurrent(ctx, id));
      if (current === undefined) return;
      const outcome = await attempt(current, deps.channels, job.signal);
      // On the job's last run, a failure moves on instead of retrying: the notification always
      // ends final (and its plaintext cleared), never stranded in the dead-letter queue.
      const next = await record(db, job.businessId, current, outcome, job.retryCount < retryLimit);
      if (next === 'done') return;
      if (next !== 'next_channel') throw new NotificationDeliveryError(next.retry);
    }
  };
}

/** True only for a RenderedMessage made for `channel`: adapters refuse anything else. */
export function isRenderedFor(message: unknown, channel: Channel): message is RenderedMessage {
  return message instanceof RenderedMessage && message.channel === channel;
}
