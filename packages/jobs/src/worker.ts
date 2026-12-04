// The job worker runtime (ARCHITECTURE §11). It runs pg-boss as app_platform, against the schema
// that migration 0002 created (pg-boss is started with `migrate: false`), and at start:
// 1. creates every queue in the registry, and its dead-letter queue, with the queue's retry policy
//    (retries with exponential back-off, a timeout, then the dead-letter queue);
// 2. registers a handler for every queue (the Handlers type makes a missing one a compile error,
//    and start() refuses a map that does not match the registry at run time too);
// 3. registers the schedules. pg-boss sends each occurrence of a schedule once, however many
//    workers run it (https://pgboss.io, "Scheduling"): these are the singleton schedules.
//
// Handlers must be idempotent: a job can run again after a crash or a timeout. A business job's
// handler receives its business id and does its work inside `withBusiness()`.
import { assertUuid } from '@platform/db';
import { PgBoss, type Job } from 'pg-boss';
import { PGBOSS_SCHEMA } from './construction.js';
import type { BusinessJobData } from './producer.js';
import type { QueueDefinition, Queues } from './queues.js';
import type { Schedule } from './schedules.js';

export interface BusinessJob<P> {
  readonly id: string;
  readonly businessId: string;
  readonly payload: P;
  /** 0 on the first attempt. */
  readonly retryCount: number;
}

export interface PlatformJob<P> {
  readonly id: string;
  readonly payload: P;
  readonly retryCount: number;
}

export type HandlerFor<Q> =
  Q extends QueueDefinition<string, infer P, 'business'>
    ? (job: BusinessJob<P>) => Promise<void>
    : Q extends QueueDefinition<string, infer P, 'platform'>
      ? (job: PlatformJob<P>) => Promise<void>
      : never;

/** A queue registry: QUEUES in the app, a small one in tests. */
export type Registry = Readonly<Record<string, QueueDefinition>>;

/** One handler for every queue in the registry, under the same keys. */
export type Handlers<R extends Registry = Queues> = { readonly [K in keyof R]: HandlerFor<R[K]> };

export interface WorkerOptions<R extends Registry = Queues> {
  /** An app_platform connection string: pg-boss's own tables. */
  readonly connectionString: string;
  /** The registry (the app passes QUEUES). */
  readonly queues: R;
  readonly handlers: Handlers<R>;
  /** The app passes SCHEDULES. */
  readonly schedules: readonly Schedule[];
  /** How often an idle worker polls each queue. Default 2 s (pg-boss's default). */
  readonly pollingIntervalSeconds?: number;
  /**
   * How often the scheduler claims a pass over the schedules (1 to 45). Default 30, pg-boss's own;
   * tests lower it so a schedule registered after start is evaluated at once.
   */
  readonly cronMonitorIntervalSeconds?: number;
  /** pg-boss 'error' events (connection errors, failed maintenance). Never carries job data. */
  readonly onError: (error: Error) => void;
}

export interface RunningWorker {
  /** Stops fetching, waits up to `timeoutMs` for running jobs, then closes the connections. */
  stop(timeoutMs?: number): Promise<void>;
}

const queueOptions = (q: QueueDefinition) => ({
  retryLimit: q.retry.retryLimit,
  retryDelay: q.retry.retryDelaySeconds,
  retryBackoff: true,
  retryDelayMax: q.retry.retryDelayMaxSeconds,
  expireInSeconds: q.retry.expireInSeconds,
});

function assertHandlersMatch(queues: Registry, handlers: Readonly<Record<string, unknown>>): void {
  const expected = Object.keys(queues).sort();
  const given = Object.keys(handlers).sort();
  if (expected.join() !== given.join()) {
    throw new Error(
      `worker handlers must match the queue registry: expected [${expected.join(', ')}], ` +
        `got [${given.join(', ')}]`,
    );
  }
  for (const key of given) {
    if (typeof handlers[key] !== 'function') {
      throw new Error(`worker handler for ${key} is not a function`);
    }
  }
}

/** The handler call for one pg-boss job of `queue`, after checking its data. */
function dispatch(
  queue: QueueDefinition,
  handler: (job: never) => Promise<void>,
  job: Job<unknown>,
): Promise<void> {
  const call = handler as (job: BusinessJob<unknown> | PlatformJob<unknown>) => Promise<void>;
  if (queue.scope === 'platform') {
    return call({ id: job.id, payload: queue.parse(job.data), retryCount: job.retryCount });
  }
  const data = job.data as Partial<BusinessJobData> | null;
  return call({
    id: job.id,
    businessId: assertUuid(data?.businessId, 'job businessId'),
    payload: queue.parse(data?.payload),
    retryCount: job.retryCount,
  });
}

export async function startJobWorker<R extends Registry>(
  options: WorkerOptions<R>,
): Promise<RunningWorker> {
  const handlers = options.handlers as Readonly<Record<string, (job: never) => Promise<void>>>;
  assertHandlersMatch(options.queues, handlers);
  const boss = new PgBoss({
    connectionString: options.connectionString,
    schema: PGBOSS_SCHEMA,
    // The schema belongs to the migrations (0002); pg-boss refuses to start on another version.
    migrate: false,
    createSchema: false,
    // Rebuilding indexes needs table ownership, which app_platform does not have.
    reindex: false,
    instanceName: 'worker',
    ...(options.cronMonitorIntervalSeconds === undefined
      ? {}
      : { cronMonitorIntervalSeconds: options.cronMonitorIntervalSeconds }),
  });
  boss.on('error', (error: Error) => {
    options.onError(error);
  });
  await boss.start();
  try {
    for (const [key, queue] of Object.entries(options.queues)) {
      await boss.createQueue(queue.deadLetter);
      await boss.createQueue(queue.name, { ...queueOptions(queue), deadLetter: queue.deadLetter });
      // A changed policy reaches a queue that already exists (deadLetter cannot change).
      await boss.updateQueue(queue.name, queueOptions(queue));
      const handler = handlers[key];
      if (handler === undefined) throw new Error(`worker handler for ${key} is missing`);
      await boss.work<unknown>(
        queue.name,
        { pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2, batchSize: 1 },
        async ([job]) => {
          if (job !== undefined) await dispatch(queue, handler, job);
        },
      );
    }
    for (const s of options.schedules) {
      await boss.schedule(
        s.queue.name,
        s.cron,
        {},
        s.secondPrecision ? { precision: 'second' } : {},
      );
    }
  } catch (error) {
    await boss.stop({ graceful: false });
    throw error;
  }
  return {
    async stop(timeoutMs = 30_000) {
      await boss.stop({ graceful: true, timeout: timeoutMs });
    },
  };
}
