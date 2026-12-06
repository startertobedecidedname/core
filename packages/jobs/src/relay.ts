// The outbox relay (ARCHITECTURE §11). The worker, as app_platform, finds the businesses with
// outbox rows it may try now, the one whose row has been due longest first (scanPendingOutbox:
// business ids and counts only), then for each one, inside that business's own context:
// - locks its due rows of the queues this release knows (FOR UPDATE SKIP LOCKED, so two workers
//   never take the same row);
// - sends each to pg-boss in the same transaction, with the outbox row's id as the job id (a row
//   relayed twice still makes one job: pg-boss skips a duplicate id);
// - marks it relayed.
// A row this release cannot send is never refused or dropped: it stays pending, and a worker on a
// release that can sends it (in a rolling deploy, a row from a newer release).
// - A row of a queue this release does not know is not even scanned, so it never takes a place.
// - A row whose payload its parser refuses is held: counted, and given a time to try again
//   (next_attempt_at, with back-off), before which it is neither scanned nor read. So held rows
//   never keep their business at the front of the relay, or that business's newer rows behind them.
// The worker's signals (outboxTotals) show rows that wait too long. If pg-boss refuses a send, the
// business's transaction rolls back, its rows stay pending, and the next pass tries again.
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { scanPendingOutbox, schema, withBusiness, type Database } from '@platform/db';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import type { BusinessJobData } from './worker.js';
import type { QueueDefinition } from './queues.js';

/** At most this many businesses per pass, and this many rows per business per pass. */
const BUSINESSES_PER_PASS = 50;
const ROWS_PER_BUSINESS = 100;

/**
 * When a held row is tried again: after as long again as it has waited so far (so the wait roughly
 * doubles), at least 1 second and at most 5 minutes.
 */
const HELD_RETRY_SQL = sql`now() + least(greatest(now() - created_at, interval '1 second'), interval '5 minutes')`;

export interface RelayPassResult {
  readonly relayed: number;
  /** Rows of a known queue whose payload this release's parser refuses: left pending, retried later. */
  readonly held: number;
  /** Businesses whose rows stay pending because pg-boss refused a send. */
  readonly failed: number;
}

/** One relay pass over the businesses with rows due. */
export async function relayOutbox(
  boss: PgBoss,
  platformDb: Database,
  queues: readonly QueueDefinition[],
  report: (error: Error) => void,
): Promise<RelayPassResult> {
  const { jobOutbox } = schema;
  const byName = new Map(queues.filter((q) => q.scope === 'business').map((q) => [q.name, q]));
  const known = [...byName.keys()];
  if (known.length === 0) return { relayed: 0, held: 0, failed: 0 };
  const due = await scanPendingOutbox(platformDb, BUSINESSES_PER_PASS, known);
  let relayed = 0;
  let held = 0;
  let failed = 0;
  for (const { businessId } of due) {
    try {
      const counts = await withBusiness(platformDb, businessId, async (ctx) => {
        const rows = await ctx.tx
          .select({ id: jobOutbox.id, queue: jobOutbox.queue, payload: jobOutbox.payload })
          .from(jobOutbox)
          .where(
            and(
              eq(jobOutbox.businessId, ctx.businessId),
              isNull(jobOutbox.relayedAt),
              inArray(jobOutbox.queue, known),
              or(isNull(jobOutbox.nextAttemptAt), lte(jobOutbox.nextAttemptAt, sql`now()`)),
            ),
          )
          // Due longest first: a held row that is due again goes behind rows that waited longer.
          .orderBy(
            sql`coalesce(${jobOutbox.nextAttemptAt}, ${jobOutbox.createdAt})`,
            asc(jobOutbox.id),
          )
          .limit(ROWS_PER_BUSINESS)
          .for('update', { skipLocked: true });
        let sent = 0;
        let kept = 0;
        for (const row of rows) {
          const queue = byName.get(row.queue);
          const where = and(eq(jobOutbox.businessId, ctx.businessId), eq(jobOutbox.id, row.id));
          let payload: unknown;
          try {
            if (queue === undefined) throw new Error('unknown queue');
            payload = queue.parse(row.payload);
          } catch {
            await ctx.tx.update(jobOutbox).set({ nextAttemptAt: HELD_RETRY_SQL }).where(where);
            kept += 1;
            continue;
          }
          const data: BusinessJobData = { businessId: ctx.businessId, payload };
          await boss.send(queue.name, data as object, { id: row.id, db: fromDrizzle(ctx.tx, sql) });
          await ctx.tx
            .update(jobOutbox)
            .set({ relayedAt: sql`now()` })
            .where(where);
          sent += 1;
        }
        return { sent, kept };
      });
      relayed += counts.sent;
      held += counts.kept;
    } catch (error) {
      failed += 1;
      report(error instanceof Error ? error : new Error(String(error)));
    }
  }
  return { relayed, held, failed };
}
