// The outbox relay (ARCHITECTURE §11). The worker, as app_platform, finds the businesses with
// pending outbox rows (the job_outbox_relay_scan policy), then for each one, inside that business's
// own context:
// - locks its pending rows (FOR UPDATE SKIP LOCKED, so two workers never take the same row);
// - sends each to pg-boss in the same transaction, with the outbox row's id as the job id (a row
//   relayed twice still makes one job: pg-boss skips a duplicate id);
// - marks it relayed, or rejected with a code when its queue is unknown or its payload invalid
//   (never silently: the row stays, with the reason).
// If pg-boss refuses a send (a queue the worker has not created yet), the business's transaction
// rolls back, its rows stay pending, and the next pass tries again.
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { schema, withBusiness, type Database } from '@platform/db';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import type { BusinessJobData } from './worker.js';
import type { QueueDefinition } from './queues.js';

/** At most this many businesses per pass, and this many rows per business per pass. */
const BUSINESSES_PER_PASS = 50;
const ROWS_PER_BUSINESS = 100;

export type RejectCode = 'unknown_queue' | 'invalid_payload';

export interface RelayPassResult {
  readonly relayed: number;
  readonly rejected: number;
  /** Businesses whose rows stay pending because pg-boss refused a send. */
  readonly failed: number;
}

/** One relay pass over every business with pending rows. */
export async function relayOutbox(
  boss: PgBoss,
  platformDb: Database,
  queues: readonly QueueDefinition[],
  report: (error: Error) => void,
): Promise<RelayPassResult> {
  const { jobOutbox } = schema;
  const byName = new Map(queues.filter((q) => q.scope === 'business').map((q) => [q.name, q]));
  const pending = await platformDb
    .selectDistinct({ businessId: jobOutbox.businessId })
    .from(jobOutbox)
    .where(and(isNull(jobOutbox.relayedAt), isNull(jobOutbox.rejectedAt)))
    .limit(BUSINESSES_PER_PASS);
  let relayed = 0;
  let rejected = 0;
  let failed = 0;
  for (const { businessId } of pending) {
    try {
      const counts = await withBusiness(platformDb, businessId, async (ctx) => {
        // The relay-scan policy also shows other businesses' pending rows to app_platform, to a plain
        // SELECT. Two things keep this query to one business: the business filter, and FOR UPDATE,
        // which must also pass the tenant policy (relay.db.test.ts checks the database does that).
        const rows = await ctx.tx
          .select({ id: jobOutbox.id, queue: jobOutbox.queue, payload: jobOutbox.payload })
          .from(jobOutbox)
          .where(
            and(
              eq(jobOutbox.businessId, ctx.businessId),
              isNull(jobOutbox.relayedAt),
              isNull(jobOutbox.rejectedAt),
            ),
          )
          .orderBy(asc(jobOutbox.createdAt))
          .limit(ROWS_PER_BUSINESS)
          .for('update', { skipLocked: true });
        let sent = 0;
        let refused = 0;
        for (const row of rows) {
          const queue = byName.get(row.queue);
          let code: RejectCode | null = queue === undefined ? 'unknown_queue' : null;
          let payload: unknown;
          if (queue !== undefined) {
            try {
              payload = queue.parse(row.payload);
            } catch {
              code = 'invalid_payload';
            }
          }
          if (queue === undefined || code !== null) {
            await ctx.tx
              .update(jobOutbox)
              .set({ rejectedAt: sql`now()`, rejectCode: code ?? 'unknown_queue' })
              .where(and(eq(jobOutbox.businessId, ctx.businessId), eq(jobOutbox.id, row.id)));
            refused += 1;
            continue;
          }
          const data: BusinessJobData = { businessId: ctx.businessId, payload };
          await boss.send(queue.name, data as object, { id: row.id, db: fromDrizzle(ctx.tx, sql) });
          await ctx.tx
            .update(jobOutbox)
            .set({ relayedAt: sql`now()` })
            .where(and(eq(jobOutbox.businessId, ctx.businessId), eq(jobOutbox.id, row.id)));
          sent += 1;
        }
        return { sent, refused };
      });
      relayed += counts.sent;
      rejected += counts.refused;
    } catch (error) {
      failed += 1;
      report(error instanceof Error ? error : new Error(String(error)));
    }
  }
  return { relayed, rejected, failed };
}
