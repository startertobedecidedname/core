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

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_CODE = /^[A-Za-z0-9_]{1,32}$/;

/**
 * A relay failure as reported: the business id, and the error's name and code (the first code on
 * its cause chain), never its message, which a driver may fill with a value from the row.
 */
function relayError(what: string, businessId: string, error: unknown): Error {
  const e = error as { name?: unknown } | null;
  const name = typeof e?.name === 'string' && SAFE_NAME.test(e.name) ? e.name : 'Error';
  let code: string | undefined;
  for (let c: unknown = error; c instanceof Error && code === undefined; c = c.cause) {
    const value = (c as { code?: unknown }).code;
    if (typeof value === 'string' && SAFE_CODE.test(value)) code = value;
  }
  const label = code === undefined ? name : `${name} [${code}]`;
  return new Error(`relay: ${what} in business ${businessId} (${label})`, { cause: error });
}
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
  /**
   * Rows pg-boss refused to take (left pending and backed off like a held row), plus businesses
   * whose whole pass failed (left pending, tried on the next pass).
   */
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
        let refused = 0;
        for (const row of rows) {
          const queue = byName.get(row.queue);
          const where = and(eq(jobOutbox.businessId, ctx.businessId), eq(jobOutbox.id, row.id));
          const backOff = () =>
            ctx.tx.update(jobOutbox).set({ nextAttemptAt: HELD_RETRY_SQL }).where(where);
          try {
            if (queue === undefined) throw new Error('unknown queue');
            // The parser only validates: the job carries the payload as stored, so a release whose
            // parser drops fields it does not know can never relay a newer row without them.
            queue.parse(row.payload);
          } catch {
            await backOff();
            kept += 1;
            continue;
          }
          const data: BusinessJobData = { businessId: ctx.businessId, payload: row.payload };
          try {
            // A savepoint per row: a send pg-boss refuses undoes that row's send alone, and the
            // row backs off like a held one, so it neither blocks the business's other rows nor
            // keeps the business at the front of every pass.
            await ctx.tx.transaction(async (rowTx) => {
              // pg-boss defers its queue foreign keys to commit; checked here, a send to a queue
              // removed since pg-boss cached it fails inside this savepoint, not at the commit.
              await rowTx.execute(sql`set constraints all immediate`);
              await boss.send(queue.name, data as object, {
                id: row.id,
                db: fromDrizzle(rowTx, sql),
              });
              await rowTx
                .update(jobOutbox)
                .set({ relayedAt: sql`now()` })
                .where(where);
            });
            sent += 1;
          } catch (error) {
            await backOff();
            refused += 1;
            report(relayError('a send failed', ctx.businessId, error));
          }
        }
        return { sent, kept, refused };
      });
      relayed += counts.sent;
      held += counts.kept;
      failed += counts.refused;
    } catch (error) {
      failed += 1;
      report(relayError('the pass failed', businessId, error));
    }
  }
  return { relayed, held, failed };
}
