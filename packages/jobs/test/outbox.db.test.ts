// The transactional outbox and its relay (ROADMAP P0-12): a job exists exactly when the business
// transaction that enqueued it commits; a key enqueues once per business; a business can enqueue
// only for itself; the worker relays, runs the job with its business, retries with back-off, and
// keeps dead letters.
import { withBusiness } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deadLetterDepth } from '../src/dead-letters.js';
import { enqueueJob } from '../src/producer.js';
import { defineQueue } from '../src/queues.js';
import {
  startJobWorker,
  type BusinessJob,
  type RunningWorker,
  type WorkerSignals,
} from '../src/worker.js';
import { bareBoss, TEST_QUEUES, urlFor, waitFor, type NotePayload } from './support.js';

const testDb = useTestDatabase();

let worker: RunningWorker;
let platform: pg.Pool;
let businessId: string;
let otherId: string;
const workerErrors: Error[] = [];
const failures: { queue: string; name: string; message: string }[] = [];
const signals: WorkerSignals[] = [];
const seen: BusinessJob<NotePayload>[] = [];
const flakyAttempts: { at: number; retryCount: number }[] = [];

interface JobRow {
  id: string;
  name: string;
  state: string;
  data: unknown;
  retry_count: number;
  output: unknown;
}

/** The pg-boss job `id`, as the worker's role sees it (app_user has no access to pg-boss). */
async function job(id: string): Promise<JobRow | undefined> {
  const { rows } = await platform.query<JobRow>(
    'select id, name, state::text, data, retry_count, output from pgboss.job where id = $1',
    [id],
  );
  return rows[0];
}

/** The outbox row `id`, read inside its business's context (RLS is forced, even on the owner). */
async function outboxRow(b: string, id: string) {
  return withBusiness(testDb.db, b, async (ctx) => {
    const { rows } = await ctx.tx.execute<{ relayed: boolean }>(
      sql`select relayed_at is not null as relayed from job_outbox where id = ${id}`,
    );
    return rows[0];
  });
}

/** The database's own error under the query wrapper: its message. */
async function dbError(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    const e = error as { cause?: { message?: string }; message?: string };
    return e.cause?.message ?? e.message ?? String(error);
  }
  return 'no error';
}

const enqueueNote = (b: string, key: string, orderId = key) =>
  withBusiness(testDb.db, b, (ctx) => enqueueJob(ctx, TEST_QUEUES.note, { orderId }, { key }));

beforeAll(async () => {
  platform = new pg.Pool({ connectionString: urlFor(testDb, 'app_platform'), max: 2 });
  businessId = (await createTestBusiness(testDb.db)).id;
  otherId = (await createTestBusiness(testDb.db)).id;
  worker = await startJobWorker({
    connectionString: urlFor(testDb, 'app_platform'),
    queues: TEST_QUEUES,
    schedules: [],
    pollingIntervalSeconds: 0.5,
    relayIntervalMs: 200,
    onError: (e) => workerErrors.push(e),
    onJobFailed: (queue, e) => failures.push({ queue, name: e.name, message: e.message }),
    signalIntervalMs: 300,
    onSignals: (s) => signals.push(s),
    handlers: {
      note: (j) => {
        seen.push(j);
        return Promise.resolve();
      },
      flaky: (j) => {
        flakyAttempts.push({ at: performance.now(), retryCount: j.retryCount });
        return Promise.reject(new Error('always fails: order o-flaky, a@example.invalid'));
      },
      heartbeat: () => Promise.resolve(),
      idle: () => Promise.resolve(),
    },
  });
});

afterAll(async () => {
  await worker.stop(5_000);
  await platform.end();
  expect(workerErrors.map((e) => e.message)).toEqual([]);
});

describe('enqueueJob() inside a business transaction', () => {
  it('a committed transaction always enqueues: the worker runs it with its business and payload', async () => {
    const result = await enqueueNote(businessId, 'o-commit');
    expect(result.created).toBe(true);
    const ran = await waitFor(
      () => Promise.resolve(seen.find((j) => j.id === result.id)),
      'the handler to run the job',
    );
    expect(ran).toMatchObject({
      id: result.id,
      businessId,
      payload: { orderId: 'o-commit' },
      retryCount: 0,
    });
    expect(ran.signal).toBeInstanceOf(AbortSignal);
    expect(await outboxRow(businessId, result.id)).toEqual({ relayed: true });
    await waitFor(
      async () => ((await job(result.id))?.state === 'completed' ? true : undefined),
      'the job to complete',
    );
    expect((await job(result.id))?.data).toEqual({ businessId, payload: { orderId: 'o-commit' } });
  });

  it('a rolled-back transaction enqueues nothing', async () => {
    let id: string | undefined;
    await expect(
      withBusiness(testDb.db, businessId, async (ctx) => {
        id = (await enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-rb' }, { key: 'o-rb' })).id;
        throw new Error('the business write failed');
      }),
    ).rejects.toThrow('the business write failed');
    expect(id).toBeDefined();
    expect(await outboxRow(businessId, id ?? '')).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await job(id ?? '')).toBeUndefined();
  });

  it('a key enqueues once: a repeat adds nothing, and returns the same job', async () => {
    const first = await enqueueNote(businessId, 'o-twice');
    const second = await enqueueNote(businessId, 'o-twice');
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
  });

  it('a key enqueues once under concurrency', async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, () => enqueueNote(businessId, 'o-race')),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
  });

  it('the same key in two businesses makes two jobs', async () => {
    const [a, b] = [
      await enqueueNote(businessId, 'o-shared'),
      await enqueueNote(otherId, 'o-shared'),
    ];
    expect(a.created && b.created).toBe(true);
    expect(a.id).not.toBe(b.id);
  });

  it('refuses a payload the queue does not accept, a platform queue, and a bad key', async () => {
    await withBusiness(testDb.db, businessId, async (ctx) => {
      await expect(
        enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o', phone: 'x' } as never, { key: 'bad' }),
      ).rejects.toThrow('expected { orderId }');
      await expect(
        enqueueJob(ctx, TEST_QUEUES.idle as never, {} as never, { key: 'platform' }),
      ).rejects.toThrow('is not a business queue');
      await expect(
        enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o' }, { key: 'has space' }),
      ).rejects.toThrow('job key');
    });
  });
});

describe('enqueueJob() payload limits', () => {
  it('refuses a payload over 4 KiB or one the database cannot store, leaving the transaction usable', async () => {
    const loose = defineQueue('test.loose', {
      scope: 'business',
      parse: (p: unknown) => p as { blob: string },
    });
    await withBusiness(testDb.db, businessId, async (ctx) => {
      await expect(
        enqueueJob(ctx, loose, { blob: 'x'.repeat(5000) }, { key: 'too-big' }),
      ).rejects.toThrow('job payload: a JSON object of at most 4 KiB');
      await expect(enqueueJob(ctx, loose, { blob: 'nul \u0000' }, { key: 'nul' })).rejects.toThrow(
        'job payload: a JSON object of at most 4 KiB',
      );
      await expect(
        enqueueJob(ctx, loose, ['not', 'an', 'object'] as never, { key: 'array' }),
      ).rejects.toThrow('job payload: a JSON object of at most 4 KiB');
      // The caller's transaction is still usable, and a fitting payload is enqueued.
      expect((await enqueueJob(ctx, loose, { blob: 'fits' }, { key: 'fits' })).created).toBe(true);
    });
  });
});

describe('the database binds a job to its business', () => {
  const insertAs = (b: string, values: string) =>
    withBusiness(testDb.db, b, (ctx) =>
      ctx.tx.execute(
        sql.raw(`insert into job_outbox (business_id, queue, key, payload) values ${values}`),
      ),
    );

  it('app_user cannot enqueue for another business', async () => {
    expect(
      await dbError(
        insertAs(businessId, `('${otherId}', 'test.note', 'forged', '{"orderId":"x"}')`),
      ),
    ).toMatch(/row-level security/);
  });

  it('app_user cannot enqueue to a platform or dead-letter queue', async () => {
    for (const queue of ['platform.heartbeat', 'test.note.dead']) {
      expect(
        await dbError(insertAs(businessId, `('${businessId}', '${queue}', 'k', '{}')`)),
        queue,
      ).toMatch(/job_outbox_queue_format/);
    }
  });

  it('app_user cannot change, relay or remove an outbox row, or reach pg-boss', async () => {
    const { id } = await enqueueNote(businessId, 'o-locked');
    for (const statement of [
      `update job_outbox set relayed_at = now() where id = '${id}'`,
      `delete from job_outbox where id = '${id}'`,
      'select 1 from pgboss.job limit 1',
      `insert into pgboss.job_common (name, data) values ('test.note', '{}')`,
    ]) {
      expect(
        await dbError(
          withBusiness(testDb.db, businessId, (ctx) => ctx.tx.execute(sql.raw(statement))),
        ),
        statement,
      ).toMatch(/permission denied/);
    }
  });
});

describe('the worker', () => {
  it('retries a failing job with back-off, then keeps it in the dead-letter queue for 365 days', async () => {
    const { id } = await withBusiness(testDb.db, businessId, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.flaky, { orderId: 'o-flaky' }, { key: 'o-flaky' }),
    );
    const dead = await waitFor(
      async () => {
        const { rows } = await platform.query<{ data: unknown; days: number }>(
          `select data, extract(epoch from keep_until - created_on) / 86400 as days
           from pgboss.job where name = 'test.flaky.dead'`,
        );
        return rows[0];
      },
      'the dead-letter job',
      30_000,
    );
    // The first run and its two retries; the dead-letter queue has the same data.
    expect(flakyAttempts.map((a) => a.retryCount)).toEqual([0, 1, 2]);
    expect(dead.data).toEqual({ businessId, payload: { orderId: 'o-flaky' } });
    expect(Math.round(dead.days)).toBe(365);
    // The dead letter is counted for an alert; the heartbeat has no dead-letter queue to count.
    expect(await deadLetterDepth(platform, Object.values(TEST_QUEUES))).toEqual({
      'test.flaky': 1,
    });
    // Back-off. pg-boss waits retryDelay × 2^n / 2 × (1 + random) before retry n: 1 to 2 s before
    // the first retry, then 2 to 4 s (capped at 4) before the second. Without back-off both waits
    // would be 1 s, plus at most one 0.5 s poll.
    const [a, b, c] = flakyAttempts.map((x) => x.at);
    expect((b ?? 0) - (a ?? 0)).toBeGreaterThanOrEqual(950);
    expect((c ?? 0) - (b ?? 0)).toBeGreaterThanOrEqual(1_950);
    // The failure is stored on the job, and reported to the worker's log, as a name only: the
    // handler's message quotes data.
    const failed = await job(id);
    expect(failed).toMatchObject({ state: 'failed', retry_count: 2 });
    expect(JSON.stringify(failed?.output)).not.toMatch(/o-flaky|example|always fails|at /);
    expect(failed?.output).toMatchObject({ name: 'JobFailedError', message: 'Error' });
    const reported = failures.filter((f) => f.queue === 'test.flaky');
    expect(reported).toHaveLength(3);
    expect(reported[0]).toEqual({ queue: 'test.flaky', name: 'JobFailedError', message: 'Error' });
    expect(JSON.stringify(failures)).not.toMatch(/o-flaky|example|always fails/);
    // The dead letter reaches the worker's signals.
    await waitFor(
      () =>
        Promise.resolve(signals.some((x) => x.deadLetters['test.flaky'] === 1) ? true : undefined),
      'the dead letter in the signals',
    );
  });

  it('refuses a platform job whose payload its queue does not accept', async () => {
    const boss = await bareBoss(testDb);
    try {
      const id = await boss.send('platform.test_idle', { unexpected: true });
      await waitFor(
        () => Promise.resolve(failures.some((f) => f.queue === 'platform.test_idle') || undefined),
        'the bad platform job to fail',
      );
      expect(failures.find((f) => f.queue === 'platform.test_idle')).toEqual({
        queue: 'platform.test_idle',
        name: 'JobFailedError',
        message: 'TypeError',
      });
      expect((await job(id ?? ''))?.state).not.toBe('completed');
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});
