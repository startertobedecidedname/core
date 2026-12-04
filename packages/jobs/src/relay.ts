// The outbox relay (ARCHITECTURE §11). The worker, as app_platform, finds the businesses with
// pending outbox rows, the longest-waiting first (scanPendingOutbox: business ids and counts only),
// then for each one, inside that business's own context:
// - locks its pending rows of the queues this release knows (FOR UPDATE SKIP LOCKED, so two
//   workers never take the same row);
// - sends each to pg-boss in the same transaction, with the outbox row's id as the job id (a row
//   relayed twice still makes one job: pg-boss skips a duplicate id);
// - marks it relayed.
// A row this release cannot send (a queue it does not know, or a payload its parser refuses: in a
// rolling deploy, a row from a newer release) is never refused or dropped: it stays pending, and a
// worker on the newer release sends it. Rows of unknown queues are not even scanned, so they never
// take a business's place in a pass; a refused payload is counted as held. outboxBacklog() is the signal for
// rows that wait too long. If pg-boss refuses a send, the business's transaction rolls back, its
// rows stay pending, and the next pass tries again.
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { scanPendingOutbox, schema, withBusiness, type Database } from '@platform/db';
import { fromDrizzle, type PgBoss } from 'pg-boss';
import type { BusinessJobData } from './worker.js';
import type { QueueDefinition } from './queues.js';

/** At most this many businesses per pass, and this many rows per business per pass. */
const BUSINESSES_PER_PASS = 50;
const ROWS_PER_BUSINESS = 100;

export interface RelayPassResult {
  readonly relayed: number;
  /** Rows of a known queue whose payload this release's parser refuses: left pending. */
  readonly held: number;
  /** Businesses whose rows stay pending because pg-boss refused a send. */
  readonly failed: number;
}

/** One relay pass over the businesses with pending rows. */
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
  const pending = await scanPendingOutbox(platformDb, BUSINESSES_PER_PASS, known);
  let relayed = 0;
  let held = 0;
  let failed = 0;
  for (const { businessId } of pending) {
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
            ),
          )
          .orderBy(asc(jobOutbox.createdAt))
          .limit(ROWS_PER_BUSINESS)
          .for('update', { skipLocked: true });
        let sent = 0;
        let kept = 0;
        for (const row of rows) {
          const queue = byName.get(row.queue);
          let payload: unknown;
          try {
            if (queue === undefined) throw new Error('unknown queue');
            payload = queue.parse(row.payload);
          } catch {
            kept += 1;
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

export interface OutboxBacklog {
  /** Pending rows across the businesses scanned (the longest-waiting first, up to 1000). */
  readonly pending: number;
  /** How long the oldest pending row has waited, in seconds; 0 with nothing pending. */
  readonly oldestAgeSeconds: number;
}

/**
 * The outbox backlog, for an alert: a row that waits long is one no running worker can send (a
 * queue or payload it does not know) or a relay that is failing. Counts only. Runs as app_platform.
 */
export async function outboxBacklog(platformDb: Database): Promise<OutboxBacklog> {
  const businesses = await scanPendingOutbox(platformDb, 1000);
  return {
    pending: businesses.reduce((sum, b) => sum + b.pending, 0),
    oldestAgeSeconds: businesses[0]?.oldestAgeSeconds ?? 0,
  };
}
