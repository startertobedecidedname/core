// Enqueueing (ARCHITECTURE §11): the transactional outbox. A business job is a row in `job_outbox`,
// written in the business's own tenant transaction as app_user. RLS binds it to that business, so
// it commits with the business write or not at all, and no business can enqueue for another. The
// worker relays committed rows into pg-boss (relay.ts). app_user has no privilege in pg-boss.
import { and, eq, sql } from 'drizzle-orm';
import { schema, type TenantContext } from '@platform/db';
import type { PayloadOf, QueueDefinition } from './queues.js';

export interface EnqueueOptions {
  /**
   * What makes this job unique within its queue and business, such as `order:<id>:accepted`. The
   * same key enqueues once for as long as the outbox row is kept: a repeat (a retried request, a
   * replayed webhook) adds nothing. Codes and ids only, never personal data.
   */
  readonly key: string;
}

export interface EnqueueResult {
  /** The outbox row's id, which is also the pg-boss job's id once relayed. */
  readonly id: string;
  /** False when a job with this key already existed. */
  readonly created: boolean;
}

// The same rule as the outbox's CHECK constraint, so a bad key fails here, before it can abort the
// caller's transaction.
const KEY = /^[A-Za-z0-9_.:-]{1,200}$/;

export function assertJobKey(key: unknown): string {
  if (typeof key !== 'string' || !KEY.test(key)) {
    throw new TypeError('job key: 1 to 200 of letters, digits, and _ . : -');
  }
  return key;
}

/**
 * Enqueues a business job inside `ctx`'s transaction: it exists only if that transaction commits.
 * The payload is checked by the queue's parser here, and again by the worker.
 */
export async function enqueueJob<Q extends QueueDefinition<string, unknown, 'business'>>(
  ctx: TenantContext,
  queue: Q,
  payload: PayloadOf<Q>,
  options: EnqueueOptions,
): Promise<EnqueueResult> {
  if ((queue as QueueDefinition).scope !== 'business') {
    throw new TypeError(`enqueueJob: ${queue.name} is not a business queue`);
  }
  const key = assertJobKey(options.key);
  const parsed = queue.parse(payload) as Record<string, unknown>;
  const { jobOutbox } = schema;
  // Only the four columns app_user may write (migration 0002): the id, the time and the relay's
  // columns are never the caller's to choose.
  const inserted = await ctx.tx.execute<{ id: string }>(sql`
    insert into job_outbox (business_id, queue, key, payload)
    values (${ctx.businessId}, ${queue.name}, ${key}, ${JSON.stringify(parsed)}::jsonb)
    on conflict (business_id, queue, key) do nothing
    returning id`);
  const created = inserted.rows[0];
  if (created !== undefined) return { id: created.id, created: true };
  const [existing] = await ctx.tx
    .select({ id: jobOutbox.id })
    .from(jobOutbox)
    .where(
      and(
        eq(jobOutbox.businessId, ctx.businessId),
        eq(jobOutbox.queue, queue.name),
        eq(jobOutbox.key, key),
      ),
    );
  if (existing === undefined) throw new Error('enqueueJob: the existing job is not visible');
  return { id: existing.id, created: false };
}
