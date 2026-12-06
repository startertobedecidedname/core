// The job worker runtime (ARCHITECTURE §11). It runs pg-boss as app_platform, against the schema
// migration 0005 created (pg-boss is started with `migrate: false`), and at start:
// 1. creates every queue in the registry and its dead-letter queue, and applies the queue's policy
//    (retries with exponential back-off, a timeout, the dead-letter queue; dead letters are kept
//    DEAD_LETTER_RETENTION_SECONDS). A policy change reaches only jobs sent after it: pg-boss
//    copies the policy onto each job when it is inserted. In a rolling deploy the last worker to
//    start sets the policy;
// 2. registers a handler for every queue (the Handlers type makes a missing one a compile error;
//    start() refuses a map that does not match the registry at run time too);
// 3. registers the schedules and removes those listed as retired, and no other: a schedule it does
//    not list may be another release's. pg-boss sends each occurrence of a schedule once, however
//    many workers run it;
// 4. relays the outbox into pg-boss (relay.ts), every `relayIntervalMs`;
// 5. reports its signals every `signalIntervalMs`: the outbox totals (pending rows, rows held back
//    for a payload a release could not parse, the oldest row's age) and dead-letter depth. Counts
//    only; the app logs them, and alerts read them.
//
// Handlers must be idempotent: a job can run again after a crash or a timeout. When a job times
// out, pg-boss fails it and aborts `signal`, but cannot stop the handler: a handler stops its work
// when `signal` aborts, or a retry may run beside it. A business job's handler receives its
// business id (taken by the relay from the outbox row, which RLS bound to that business) and does
// its work inside `withBusiness()`.
//
// A handler's error is reported (name and message, to the worker's log) and stored by pg-boss on
// the job row as its name and code only: job rows are not under RLS and are kept for days, so an
// error's message, details and stack (which may quote data) never reach them.
import { assertUuid, outboxTotals, type Database, type OutboxTotals } from '@platform/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { PgBoss, type Job } from 'pg-boss';
import { PGBOSS_SCHEMA } from './construction.js';
import { DEAD_LETTER_RETENTION_SECONDS, type QueueDefinition, type Queues } from './queues.js';
import { deadLetterDepth } from './dead-letters.js';
import { relayOutbox } from './relay.js';
import type { RetiredSchedule, Schedule } from './schedules.js';

/** The data of a business job in pg-boss: its business, and the queue's payload. */
export interface BusinessJobData<P = unknown> {
  readonly businessId: string;
  readonly payload: P;
}

export interface BusinessJob<P> {
  readonly id: string;
  readonly businessId: string;
  readonly payload: P;
  /** 0 on the first attempt. */
  readonly retryCount: number;
  /** Aborts when the job times out or the worker stops: stop the work. */
  readonly signal: AbortSignal;
}

export interface PlatformJob<P> {
  readonly id: string;
  readonly payload: P;
  readonly retryCount: number;
  readonly signal: AbortSignal;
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
  /** An app_platform connection string: pg-boss's tables, and the outbox relay. */
  readonly connectionString: string;
  /** The registry (the app passes QUEUES). */
  readonly queues: R;
  readonly handlers: Handlers<R>;
  /** The app passes SCHEDULES. */
  readonly schedules: readonly Schedule[];
  /** Schedules to remove at start (the app passes RETIRED_SCHEDULES). Nothing else is removed. */
  readonly retiredSchedules?: readonly RetiredSchedule[];
  /** How often an idle worker polls each queue. Default 2 s (pg-boss's default). */
  readonly pollingIntervalSeconds?: number;
  /**
   * How often the scheduler claims a pass over the schedules (1 to 45). Default 30, pg-boss's own;
   * tests lower it so a schedule registered after start is evaluated at once.
   */
  readonly cronMonitorIntervalSeconds?: number;
  /** How often the outbox is relayed. Default 1000 ms. */
  readonly relayIntervalMs?: number;
  /** How often signals are reported. Default 60 000 ms. */
  readonly signalIntervalMs?: number;
  /** pg-boss 'error' events and relay failures. Never carries job data. */
  readonly onError: (error: Error) => void;
  /**
   * A handler failed (the job retries or goes to its dead-letter queue). The error is the sanitized
   * one stored on the job (its name and code only): a handler's message may quote data.
   */
  readonly onJobFailed: (queue: string, error: JobFailedError) => void;
  /** The worker's signals, every `signalIntervalMs`. */
  readonly onSignals: (signals: WorkerSignals) => void;
}

/** What an alert reads. Counts and ages only. */
export interface WorkerSignals {
  readonly outbox: OutboxTotals;
  /** Waiting dead letters per queue name; a queue with none is absent. */
  readonly deadLetters: Readonly<Record<string, number>>;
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

/** What pg-boss stores on the job row for a failure: a name and a code, nothing the error carried. */
export class JobFailedError extends Error {
  constructor(name: string, code: string | undefined) {
    super(code === undefined ? name : `${name} ${code}`);
    this.name = 'JobFailedError';
    this.stack = `${this.name}: ${this.message}`;
  }
}

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_CODE = /^[A-Za-z0-9_]{1,32}$/;

function sanitized(error: unknown): JobFailedError {
  const e = error as { name?: unknown; code?: unknown } | null;
  const name = typeof e?.name === 'string' && SAFE_NAME.test(e.name) ? e.name : 'Error';
  const code = typeof e?.code === 'string' && SAFE_CODE.test(e.code) ? e.code : undefined;
  return new JobFailedError(name, code);
}

/** The handler call for one pg-boss job of `queue`, after checking its data. */
function dispatch(
  queue: QueueDefinition,
  handler: (job: never) => Promise<void>,
  job: Job<unknown>,
): Promise<void> {
  const call = handler as (job: BusinessJob<unknown> | PlatformJob<unknown>) => Promise<void>;
  const common = { id: job.id, retryCount: job.retryCount, signal: job.signal };
  if (queue.scope === 'platform') {
    return call({ ...common, payload: queue.parse(job.data) });
  }
  const data = job.data as Partial<BusinessJobData> | null;
  return call({
    ...common,
    businessId: assertUuid(data?.businessId, 'job businessId'),
    payload: queue.parse(data?.payload),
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
    // The schema belongs to the migrations (0005); pg-boss refuses to start on another version.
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
  const relayPool = new pg.Pool({ connectionString: options.connectionString, max: 2 });
  relayPool.on('error', options.onError);
  const relayDb = drizzle({ client: relayPool }) as unknown as Database;
  let relayTimer: NodeJS.Timeout | undefined;
  let relaying: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const queueList = Object.values(options.queues);

  await boss.start();
  try {
    for (const [key, queue] of Object.entries(options.queues)) {
      if (queue.deadLetter !== null) {
        await boss.createQueue(queue.deadLetter, {
          retentionSeconds: DEAD_LETTER_RETENTION_SECONDS,
        });
        await boss.updateQueue(queue.deadLetter, {
          retentionSeconds: DEAD_LETTER_RETENTION_SECONDS,
        });
      }
      const policy = {
        ...queueOptions(queue),
        ...(queue.deadLetter === null ? {} : { deadLetter: queue.deadLetter }),
      };
      await boss.createQueue(queue.name, policy);
      // A changed policy reaches a queue that already exists.
      await boss.updateQueue(queue.name, policy);
      const handler = handlers[key];
      if (handler === undefined) throw new Error(`worker handler for ${key} is missing`);
      await boss.work<unknown>(
        queue.name,
        { pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2, batchSize: 1 },
        async ([job]) => {
          if (job === undefined) return;
          try {
            await dispatch(queue, handler, job);
          } catch (error) {
            const stored = sanitized(error);
            options.onJobFailed(queue.name, stored);
            throw stored;
          }
        },
      );
    }
    // A schedule is removed only when it is listed as retired: in a rolling deploy, a schedule this
    // release does not list may be a newer release's (on a queue it knows or not), and an older
    // worker that restarts must not remove it. Every schedule here uses pg-boss's default key, ''.
    for (const r of options.retiredSchedules ?? []) {
      await boss.unschedule(r.queue, r.key ?? '');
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
    await relayPool.end();
    throw error;
  }

  const relayLoop = () => {
    if (stopped) return;
    relaying = relayOutbox(boss, relayDb, queueList, options.onError)
      .catch((error: unknown) => {
        options.onError(error instanceof Error ? error : new Error(String(error)));
      })
      .finally(() => {
        if (!stopped) relayTimer = setTimeout(relayLoop, options.relayIntervalMs ?? 1000);
      });
  };
  relayLoop();

  let signalTimer: NodeJS.Timeout | undefined;
  let signalling: Promise<unknown> = Promise.resolve();
  const signalLoop = () => {
    if (stopped) return;
    signalling = (async () => {
      const [outbox, deadLetters] = await Promise.all([
        outboxTotals(relayDb),
        deadLetterDepth(relayPool, queueList),
      ]);
      options.onSignals({ outbox, deadLetters });
    })()
      .catch((error: unknown) => {
        options.onError(error instanceof Error ? error : new Error(String(error)));
      })
      .finally(() => {
        if (!stopped) signalTimer = setTimeout(signalLoop, options.signalIntervalMs ?? 60_000);
      });
  };
  signalTimer = setTimeout(signalLoop, options.signalIntervalMs ?? 60_000);

  // One stop for every caller: a pool ends only once.
  let stopping: Promise<void> | undefined;
  return {
    stop(timeoutMs = 30_000) {
      stopping ??= (async () => {
        stopped = true;
        clearTimeout(relayTimer);
        clearTimeout(signalTimer);
        await Promise.all([relaying, signalling]);
        try {
          await boss.stop({ graceful: true, timeout: timeoutMs });
        } finally {
          await relayPool.end();
        }
      })();
      return stopping;
    },
  };
}
