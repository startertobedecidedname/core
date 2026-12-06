// Consent (GUARDRAILS §3.6, ARCHITECTURE §10). `consent_records` is append-only: a grant and a
// withdrawal are both new rows, and the latest row for a recipient, channel and purpose decides.
// Records hold the recipient's hash, never the address.
//
// The rule (a build-time default, listed for the product lead):
// - marketing needs a current grant, on every channel: off by default;
// - transactional needs no grant, except on channels that need an opt-in for every message
//   (WhatsApp), but a withdrawal is honoured.
// send() checks it before anything is queued; the worker checks it again before each delivery, so
// a withdrawal takes effect at the next send.
import { sql } from 'drizzle-orm';
import type { TenantContext } from '@platform/db';
import { ADDRESS_KIND, OPT_IN_CHANNELS, type Channel, type Purpose } from './channels.js';
import { normaliseAddress, type RecipientHashKey } from './recipient.js';

export interface ConsentInput {
  readonly channel: Channel;
  /** The email address or E.164 number. Hashed here; never stored. */
  readonly address: string;
  readonly purpose: Purpose;
  /** True records a grant, false a withdrawal. */
  readonly granted: boolean;
  /** Where it was given or withdrawn, as a code: `checkout`, `settings`, `unsubscribe`, ... */
  readonly source: string;
}

const SOURCE = /^[a-z][a-z0-9_]{0,63}$/;

/** Appends a consent record in the caller's tenant transaction. */
export async function recordConsent(
  ctx: TenantContext,
  hashKey: RecipientHashKey,
  input: ConsentInput,
): Promise<void> {
  if (!SOURCE.test(input.source)) throw new TypeError('consent source: a lower-case code');
  if (typeof input.granted !== 'boolean') throw new TypeError('consent granted: a boolean');
  const kind = ADDRESS_KIND[input.channel];
  const hash = hashKey.hash(ctx.businessId, kind, normaliseAddress(kind, input.address));
  await ctx.tx.execute(sql`
    insert into consent_records (business_id, channel, recipient_hash, purpose, granted, source)
    values (${ctx.businessId}, ${input.channel}, ${hash}, ${input.purpose}, ${input.granted},
            ${input.source})`);
}

/** Whether a message of `purpose` may go to the recipient with `recipientHash` on `channel` now. */
export async function consentAllows(
  ctx: TenantContext,
  channel: Channel,
  recipientHash: string,
  purpose: Purpose,
): Promise<boolean> {
  const { rows } = await ctx.tx.execute<{ granted: boolean }>(sql`
    select granted from consent_records
    where business_id = ${ctx.businessId} and recipient_hash = ${recipientHash}
      and channel = ${channel} and purpose = ${purpose}
    order by seq desc limit 1`);
  const latest = rows[0]?.granted;
  const needsGrant = purpose === 'marketing' || OPT_IN_CHANNELS.has(channel);
  return needsGrant ? latest === true : latest !== false;
}
