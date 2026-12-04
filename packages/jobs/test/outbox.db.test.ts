// Transactional enqueue (ROADMAP P0-12): a job exists exactly when the business transaction that
// enqueued it commits; a key enqueues once; the worker runs it with its business; failures retry
// with back-off and then go to the dead-letter queue.
import { withBusiness } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jobId } from '../src/job-id.js';
import { startJobProducer, type JobProducer } from '../src/producer.js';
import { startJobWorker, type BusinessJob, type RunningWorker } from '../src/worker.js';
import { TEST_QUEUES, urlFor, waitFor, type NotePayload } from './support.js';

const testDb = useTestDatabase();

let producer: JobProducer;
let worker: RunningWorker;
let platform: pg.Pool;
let businessId: string;
const workerErrors: Error[] = [];
const seen: BusinessJob<NotePayload>[] = [];
const flakyAttempts: { at: number; retryCount: number }[] = [];

interface JobRow {
  id: string;
  name: string;
  state: string;
  data: unknown;
  retry_count: number;
}

/** The job `id` as the worker's role sees it (app_user cannot read job rows). */
async function job(id: string): Promise<JobRow | undefined> {
  const { rows } = await platform.query<JobRow>(
    'select id, name, state::text, data, retry_count from pgboss.job where id = $1',
    [id],
  );
  return rows[0];
}

beforeAll(async () => {
  platform = new pg.Pool({ connectionString: urlFor(testDb, 'app_platform'), max: 2 });
  // The worker creates the queues; the producer sends to them.
  worker = await startJobWorker({
    connectionString: urlFor(testDb, 'app_platform'),
    queues: TEST_QUEUES,
    schedules: [],
    pollingIntervalSeconds: 0.5,
    onError: (e) => workerErrors.push(e),
    handlers: {
      note: (j) => {
        seen.push(j);
        return Promise.resolve();
      },
      flaky: (j) => {
        flakyAttempts.push({ at: performance.now(), retryCount: j.retryCount });
        return Promise.reject(new Error('always fails'));
      },
      heartbeat: () => Promise.resolve(),
      idle: () => Promise.resolve(),
    },
  });
  producer = await startJobProducer({ connectionString: urlFor(testDb, 'app_user') });
  businessId = (await createTestBusiness(testDb.db)).id;
});

afterAll(async () => {
  await producer.stop();
  await worker.stop(5_000);
  await platform.end();
  expect(workerErrors.map((e) => e.message)).toEqual([]);
});

describe('enqueue() inside a business transaction', () => {
  it('a committed transaction always enqueues: the job holds the business and the payload', async () => {
    const result = await withBusiness(testDb.db, businessId, (ctx) =>
      producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o-commit' }, { key: 'o-commit' }),
    );
    expect(result).toEqual({
      id: jobId('test.note', businessId, 'o-commit'),
      created: true,
    });
    const row = await job(result.id);
    expect(row).toMatchObject({
      name: 'test.note',
      data: { businessId, payload: { orderId: 'o-commit' } },
    });
  });

  it('a rolled-back transaction enqueues nothing', async () => {
    const id = jobId('test.note', businessId, 'o-rollback');
    let enqueued: { created: boolean } | undefined;
    await expect(
      withBusiness(testDb.db, businessId, async (ctx) => {
        enqueued = await producer.enqueue(
          ctx,
          TEST_QUEUES.note,
          { orderId: 'o-rollback' },
          { key: 'o-rollback' },
        );
        throw new Error('the business write failed');
      }),
    ).rejects.toThrow('the business write failed');
    // The send itself succeeded inside the transaction; only the rollback removed it.
    expect(enqueued?.created).toBe(true);
    expect(await job(id)).toBeUndefined();
  });

  it('a key enqueues once: a repeat adds nothing', async () => {
    const send = () =>
      withBusiness(testDb.db, businessId, (ctx) =>
        producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o-twice' }, { key: 'o-twice' }),
      );
    const first = await send();
    const second = await send();
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
  });

  it('a key enqueues once under concurrency', async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        withBusiness(testDb.db, businessId, (ctx) =>
          producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o-race' }, { key: 'o-race' }),
        ),
      ),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
  });

  it('the same key in two businesses makes two jobs', async () => {
    const other = (await createTestBusiness(testDb.db)).id;
    const send = (b: string) =>
      withBusiness(testDb.db, b, (ctx) =>
        producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o-shared' }, { key: 'o-shared' }),
      );
    const [a, b] = [await send(businessId), await send(other)];
    expect(a.created && b.created).toBe(true);
    expect(a.id).not.toBe(b.id);
  });

  it('refuses a payload the queue does not accept, and a platform queue', async () => {
    await withBusiness(testDb.db, businessId, async (ctx) => {
      await expect(
        producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o', phone: 'x' } as never, {
          key: 'bad',
        }),
      ).rejects.toThrow('expected { orderId }');
      await expect(
        producer.enqueue(ctx, TEST_QUEUES.idle as never, {} as never, { key: 'platform' }),
      ).rejects.toThrow('is not a business queue');
      await expect(
        producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o' }, { key: 'has space' }),
      ).rejects.toThrow('job key');
    });
  });
});

describe('the worker', () => {
  it('runs a committed job with its business and payload, and completes it', async () => {
    const { id } = await withBusiness(testDb.db, businessId, (ctx) =>
      producer.enqueue(ctx, TEST_QUEUES.note, { orderId: 'o-run' }, { key: 'o-run' }),
    );
    const ran = await waitFor(
      () => Promise.resolve(seen.find((j) => j.id === id)),
      'the handler to run the job',
    );
    expect(ran).toEqual({ id, businessId, payload: { orderId: 'o-run' }, retryCount: 0 });
    await waitFor(
      async () => ((await job(id))?.state === 'completed' ? true : undefined),
      'the job to complete',
    );
  });

  it('retries a failing job with back-off, then moves it to the dead-letter queue', async () => {
    const { id } = await withBusiness(testDb.db, businessId, (ctx) =>
      producer.enqueue(ctx, TEST_QUEUES.flaky, { orderId: 'o-flaky' }, { key: 'o-flaky' }),
    );
    const dead = await waitFor(
      async () => {
        const { rows } = await platform.query<{ data: unknown }>(
          `select data from pgboss.job where name = 'test.flaky.dead'`,
        );
        return rows[0];
      },
      'the dead-letter job',
      30_000,
    );
    // The first run and its two retries; the dead-letter queue has the same data.
    expect(flakyAttempts.map((a) => a.retryCount)).toEqual([0, 1, 2]);
    expect(dead.data).toEqual({ businessId, payload: { orderId: 'o-flaky' } });
    expect(await job(id)).toMatchObject({ state: 'failed', retry_count: 2 });
    // Back-off. pg-boss waits retryDelay × 2^n / 2 × (1 + random) before retry n: 1 to 2 s before
    // the first retry, then 2 to 4 s (capped at 4) before the second. Without back-off both waits
    // would be 1 s, plus at most one 0.5 s poll.
    const [a, b, c] = flakyAttempts.map((x) => x.at);
    expect((b ?? 0) - (a ?? 0)).toBeGreaterThanOrEqual(950);
    expect((c ?? 0) - (b ?? 0)).toBeGreaterThanOrEqual(1_950);
  });
});

describe('privileges', () => {
  it('app_user can insert jobs but not read, change or delete them', async () => {
    const asUser = testDb.pool('app_user');
    for (const statement of [
      'select data from pgboss.job_common limit 1',
      `update pgboss.job_common set state = 'completed'`,
      'delete from pgboss.job_common',
      `select * from pgboss.schedule`,
    ]) {
      await expect(asUser.query(statement), statement).rejects.toThrow('permission denied');
    }
  });

  it('app_platform owns nothing in pgboss and cannot create objects there', async () => {
    await expect(platform.query('create table pgboss.planted (x int)')).rejects.toThrow(
      'permission denied',
    );
    await expect(platform.query('drop table pgboss.job_common')).rejects.toThrow('must be owner');
  });
});
