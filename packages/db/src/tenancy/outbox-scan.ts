// The outbox scan (ARCHITECTURE §3 and §11): a lookup before any business context exists. The job
// relay needs to know which businesses have pending outbox rows before it can open each one's
// context. The job_outbox_relay_scan policy shows app_platform pending rows only while this
// transaction-local setting is on, and only this function sets it; it returns business ids and
// counts, never a row's queue, key or payload. Those are read inside each business's own context.
import { sql } from 'drizzle-orm';
import type { Database } from './context.js';

const OUTBOX_SCAN_SETTING = 'app.outbox_scan';

export interface PendingOutbox {
  readonly businessId: string;
  /** Pending rows of this business. */
  readonly pending: number;
  /** How long its oldest pending row has waited, in whole seconds (by the database's clock). */
  readonly oldestAgeSeconds: number;
}

/**
 * The businesses with pending outbox rows, the longest-waiting first, at most `limit`; only rows of
 * `queues` when given (the relay passes the queues it can send, so rows it must leave pending never
 * take its places). Runs as app_platform, outside any business context, in a transaction of its own.
 */
export async function scanPendingOutbox(
  db: Database,
  limit: number,
  queues?: readonly string[],
): Promise<readonly PendingOutbox[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError('scanPendingOutbox: limit must be 1 to 1000');
  }
  const queueFilter =
    queues === undefined
      ? sql`true`
      : queues.length === 0
        ? sql`false`
        : sql`queue in (${sql.join(
            queues.map((q) => sql`${q}`),
            sql`, `,
          )})`;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config(${OUTBOX_SCAN_SETTING}, 'on', true)`);
    const { rows } = await tx.execute<{ business_id: string; pending: number; age: number }>(sql`
      select business_id, count(*)::int as pending,
             floor(extract(epoch from now() - min(created_at)))::int as age
      from job_outbox
      where relayed_at is null and ${queueFilter}
      group by business_id
      order by min(created_at), business_id
      limit ${limit}`);
    return rows.map((r) => ({
      businessId: r.business_id,
      pending: r.pending,
      oldestAgeSeconds: r.age,
    }));
  });
}
