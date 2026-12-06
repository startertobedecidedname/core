// The outbox scan (ARCHITECTURE §3 and §11): a lookup before any business context exists. The job
// relay needs to know which businesses have pending outbox rows before it can open each one's
// context. The job_outbox_relay_scan policy shows app_platform pending rows only while this
// transaction-local setting is on, and only the two functions below set it; they return business
// ids, counts and ages, never a row's queue, key or payload. Those are read inside each business's
// own context.
import { sql } from 'drizzle-orm';
import { OUTBOX_SCAN_SETTING } from '../schema/jobs.js';
import type { Database } from './context.js';

export interface PendingOutbox {
  readonly businessId: string;
  /** Rows of this business the relay may try now. */
  readonly due: number;
  /** How long its oldest due row has waited since it was enqueued, in whole seconds. */
  readonly oldestAgeSeconds: number;
}

/**
 * The businesses with rows of `queues` the relay may try now, at most `limit`, the business whose
 * row has been due longest first. A row is due once its `next_attempt_at` (set when the relay held
 * it back) has passed, or at once if it was never held; a held row therefore gives up its place to
 * other businesses' rows until it is due again. Rows of other queues (a release the relay does not
 * know) are not counted, so they never take a place. Runs as app_platform, outside any business
 * context, in a transaction of its own.
 */
export async function scanPendingOutbox(
  db: Database,
  limit: number,
  queues: readonly string[],
): Promise<readonly PendingOutbox[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError('scanPendingOutbox: limit must be 1 to 1000');
  }
  if (queues.length === 0) return [];
  const queueList = sql.join(
    queues.map((q) => sql`${q}`),
    sql`, `,
  );
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config(${OUTBOX_SCAN_SETTING}, 'on', true)`);
    const { rows } = await tx.execute<{ business_id: string; due: number; age: number }>(sql`
      select business_id, count(*)::int as due,
             floor(extract(epoch from now() - min(created_at)))::int as age
      from job_outbox
      where relayed_at is null
        and queue in (${queueList})
        and (next_attempt_at is null or next_attempt_at <= now())
      group by business_id
      order by min(coalesce(next_attempt_at, created_at)), business_id
      limit ${limit}`);
    return rows.map((r) => ({
      businessId: r.business_id,
      due: r.due,
      oldestAgeSeconds: r.age,
    }));
  });
}

export interface OutboxTotals {
  /** Every pending row, of every business and queue. */
  readonly pending: number;
  /**
   * Pending rows the relay has backed off at least once: a payload it could not parse, or a send
   * pg-boss refused.
   */
  readonly held: number;
  /** How long the oldest pending row has waited since it was enqueued, in whole seconds; 0 if none. */
  readonly oldestAgeSeconds: number;
}

/** Totals over the whole outbox, for the worker's signals. Counts only. Runs as app_platform. */
export async function outboxTotals(db: Database): Promise<OutboxTotals> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config(${OUTBOX_SCAN_SETTING}, 'on', true)`);
    const { rows } = await tx.execute<{ pending: number; held: number; age: number | null }>(sql`
      select count(*)::int as pending,
             (count(*) filter (where next_attempt_at is not null))::int as held,
             floor(extract(epoch from now() - min(created_at)))::int as age
      from job_outbox
      where relayed_at is null`);
    const row = rows[0];
    return { pending: row?.pending ?? 0, held: row?.held ?? 0, oldestAgeSeconds: row?.age ?? 0 };
  });
}
