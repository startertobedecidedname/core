// Enqueueing (ARCHITECTURE §11): a business job is written by pg-boss *inside the business's tenant
// transaction*, through pg-boss's Drizzle adapter (`send(..., { db })`, https://pgboss.io, "Sending
// jobs in an existing transaction"). It commits with the business write or not at all: the
// transactional outbox, without a relay.
//
// The producer connects as app_user, the API's role. It may read pg-boss's version and queue
// tables (pg-boss reads them at start and before a send) and insert jobs; migration 0002 grants
// nothing more. It never creates queues, fetches jobs or runs maintenance: the worker does.
import { sql } from 'drizzle-orm';
import { assertUuid, type TenantContext } from '@platform/db';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { PGBOSS_SCHEMA } from './construction.js';
import { jobId } from './job-id.js';
import type { PayloadOf, QueueDefinition, QueueScope } from './queues.js';

/** The data a business job carries: its business, and the queue's payload. */
export interface BusinessJobData<P = unknown> {
  readonly businessId: string;
  readonly payload: P;
}

export interface EnqueueOptions {
  /**
   * What makes this job unique within its queue and business, such as `order:<id>:accepted`. The
   * same key enqueues once: a repeat (a retried request, a replayed webhook) adds nothing.
   */
  readonly key: string;
}

export interface EnqueueResult {
  readonly id: string;
  /** False when a job with this key already existed. */
  readonly created: boolean;
}

export interface JobProducer {
  /** Enqueues a business job inside `ctx`'s transaction: it exists only if that transaction commits. */
  enqueue<Q extends QueueDefinition<string, unknown, 'business'>>(
    ctx: TenantContext,
    queue: Q,
    payload: PayloadOf<Q>,
    options: EnqueueOptions,
  ): Promise<EnqueueResult>;
  stop(): Promise<void>;
}

export interface ProducerOptions {
  /** An app_user connection string (the API's database URL). */
  readonly connectionString: string;
  /** pg-boss's 'error' events (its own connection errors). Default: ignored by the producer. */
  readonly onError?: (error: Error) => void;
}

const scopeOf = (queue: QueueDefinition): QueueScope => queue.scope;

export async function startJobProducer(options: ProducerOptions): Promise<JobProducer> {
  const boss = new PgBoss({
    connectionString: options.connectionString,
    schema: PGBOSS_SCHEMA,
    max: 2,
    // A producer only sends: the worker owns the schema, the queues and every background task.
    migrate: false,
    createSchema: false,
    supervise: false,
    schedule: false,
    registerInstance: false,
  });
  boss.on('error', (error: Error) => options.onError?.(error));
  await boss.start();

  return {
    async enqueue(ctx, queue, payload, { key }) {
      if (scopeOf(queue) !== 'business') {
        throw new TypeError(`enqueue: ${queue.name} is not a business queue`);
      }
      const businessId = assertUuid(ctx.businessId, 'businessId');
      const data: BusinessJobData = { businessId, payload: queue.parse(payload) };
      const id = jobId(queue.name, businessId, key);
      const sent = await boss.send(queue.name, data as object, {
        id,
        db: fromDrizzle(ctx.tx, sql),
      });
      return { id, created: sent !== null };
    },
    async stop() {
      await boss.stop({ graceful: false });
    },
  };
}
