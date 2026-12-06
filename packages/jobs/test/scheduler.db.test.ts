// The scheduler and its heartbeat (ROADMAP P0-12): /ready's check fails before the first beat and
// when the last one is stale; a scheduled heartbeat makes it pass; a schedule sends each occurrence
// once however many workers run it; pg-boss runs only on the schema version migration 0005 made.
import { useTestDatabase } from '@platform/db/testing';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { pgBossSchemaVersion } from '../src/construction.js';
import {
  DEFAULT_MAX_HEARTBEAT_AGE_SECONDS,
  recordHeartbeat,
  schedulerReadiness,
  schedulerState,
  SchedulerNotReadyError,
} from '../src/heartbeat.js';
import { QUEUES } from '../src/queues.js';
import { SCHEDULES } from '../src/schedules.js';
import { startJobWorker, type RunningWorker } from '../src/worker.js';
import { bareBoss, urlFor, waitFor } from './support.js';

const testDb = useTestDatabase();
const running: RunningWorker[] = [];
const pools: pg.Pool[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((w) => w.stop(5_000)));
  await Promise.all(pools.splice(0).map((p) => p.end()));
});

function pool(role: 'app_user' | 'app_platform' | 'app_owner'): pg.Pool {
  const p = new pg.Pool({ connectionString: urlFor(testDb, role), max: 2 });
  pools.push(p);
  return p;
}

/** A worker with the real registry; its heartbeat schedule fires every second, for the test. */
async function heartbeatWorker(errors: Error[]): Promise<RunningWorker> {
  const platform = pool('app_platform');
  const worker = await startJobWorker({
    connectionString: urlFor(testDb, 'app_platform'),
    queues: QUEUES,
    schedules: [{ queue: QUEUES.heartbeat, cron: '* * * * * *', secondPrecision: true }],
    pollingIntervalSeconds: 0.5,
    // Claim a pass every second, so the schedule registered after start() is evaluated at once.
    cronMonitorIntervalSeconds: 1,
    onError: (e) => errors.push(e),
    onJobFailed: (_q, e) => errors.push(e),
    onSignals: () => undefined,
    handlers: { heartbeat: () => recordHeartbeat(platform), notification: () => Promise.resolve() },
  });
  running.push(worker);
  return worker;
}

const reset = () => pool('app_owner').query('delete from worker_heartbeats');

describe('scheduler readiness (what /ready reads)', () => {
  it('fails before the first beat: the scheduler never started', async () => {
    await reset();
    const check = schedulerReadiness(pool('app_user'));
    await expect(check()).rejects.toThrow(SchedulerNotReadyError);
    await expect(check()).rejects.toThrow('never reported a heartbeat');
  });

  it('fails when the last beat is older than the limit: the scheduler stalled', async () => {
    await reset();
    await pool('app_owner').query(
      `insert into worker_heartbeats (name, beat_at) values ('scheduler', now() - interval '181 seconds')`,
    );
    const user = pool('app_user');
    expect(await schedulerState(user)).toMatchObject({ status: 'stalled' });
    await expect(schedulerReadiness(user)()).rejects.toThrow(/last heartbeat is 18\d s old/);
  });

  it('passes on a beat up to 180 s old (three missed one-minute beats)', async () => {
    expect(DEFAULT_MAX_HEARTBEAT_AGE_SECONDS).toBe(180);
    await reset();
    await pool('app_owner').query(
      `insert into worker_heartbeats (name, beat_at) values ('scheduler', now() - interval '179 seconds')`,
    );
    await expect(schedulerReadiness(pool('app_user'))()).resolves.toBeUndefined();
  });

  it('a running worker makes it pass: the scheduled heartbeat ran its handler', async () => {
    await reset();
    const errors: Error[] = [];
    const user = pool('app_user');
    await expect(schedulerReadiness(user)()).rejects.toThrow(SchedulerNotReadyError);
    await heartbeatWorker(errors);
    await waitFor(
      async () => ((await schedulerState(user)).status === 'ok' ? true : undefined),
      'the first heartbeat',
    );
    await expect(schedulerReadiness(user)()).resolves.toBeUndefined();
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it('only the worker role records beats: app_user cannot', async () => {
    await expect(recordHeartbeat(pool('app_user'))).rejects.toThrow('permission denied');
  });
});

describe('schedules', () => {
  it('the app schedules the heartbeat every minute', () => {
    expect(SCHEDULES).toEqual([{ queue: QUEUES.heartbeat, cron: '* * * * *' }]);
  });

  it('two workers send each occurrence once (singleton schedules)', async () => {
    const errors: Error[] = [];
    const platform = pool('app_platform');
    // A schedule left by an earlier test would send its missed occurrences in a burst.
    await platform.query('delete from pgboss.schedule');
    const since = (await platform.query<{ t: string }>('select now()::text as t')).rows[0]?.t;
    await heartbeatWorker(errors);
    await heartbeatWorker(errors);
    const schedules = await platform.query<{ n: number }>(
      `select count(*)::int as n from pgboss.schedule where name = 'platform.heartbeat'`,
    );
    expect(schedules.rows[0]?.n).toBe(1);
    // Let several occurrences pass. The schedule's cursor (sent_on) is the last occurrence sent;
    // every-second occurrences since `since` number at most the whole seconds between them, plus one.
    // Each occurrence sent by both workers would make about twice that.
    // Counted from the first job sent, so start-up time cannot hide a second sender.
    const count = () =>
      platform.query<{ jobs: number; occurrences: number }>(
        `with sent as (select created_on from pgboss.job
                       where name = 'platform.heartbeat' and created_on >= $1::timestamptz)
         select (select count(*)::int from sent) as jobs,
                (select floor(extract(epoch from s.sent_on - (select date_trunc('second', min(created_on)) from sent)))::int + 1
                 from pgboss.schedule s where s.name = 'platform.heartbeat') as occurrences`,
        [since],
      );
    const seen = await waitFor(async () => {
      const row = (await count()).rows[0];
      return row !== undefined && row.jobs >= 6 ? row : undefined;
    }, 'six heartbeat jobs');
    expect(seen.jobs).toBeLessThanOrEqual(seen.occurrences);
    expect(errors.map((e) => e.message)).toEqual([]);
  });
});

describe('the pg-boss schema (migration 0005)', () => {
  it('is the schema version the installed pg-boss expects', async () => {
    const { rows } = await pool('app_platform').query<{ version: string }>(
      'select version from pgboss.version',
    );
    expect(rows.map((r) => Number(r.version))).toEqual([pgBossSchemaVersion()]);
  });

  it('a worker refuses to start on another schema version', async () => {
    const owner = pool('app_owner');
    const { rows } = await owner.query<{ version: string }>('select version from pgboss.version');
    const version = rows[0]?.version ?? '';
    await owner.query('update pgboss.version set version = $1', [String(Number(version) - 1)]);
    try {
      await expect(
        startJobWorker({
          connectionString: urlFor(testDb, 'app_platform'),
          queues: QUEUES,
          schedules: [],
          onError: () => undefined,
          onJobFailed: () => undefined,
          onSignals: () => undefined,
          handlers: { heartbeat: () => Promise.resolve(), notification: () => Promise.resolve() },
        }),
      ).rejects.toThrow('pg-boss database requires migrations');
    } finally {
      await owner.query('update pgboss.version set version = $1', [version]);
    }
  });

  it('refuses a handler map that does not match the registry', async () => {
    await expect(
      startJobWorker({
        connectionString: urlFor(testDb, 'app_platform'),
        queues: QUEUES,
        schedules: [],
        onError: () => undefined,
        onJobFailed: () => undefined,
        onSignals: () => undefined,
        handlers: {} as never,
      }),
    ).rejects.toThrow('worker handlers must match the queue registry');
  });

  it('removes a retired schedule', async () => {
    const platform = pool('app_platform');
    await platform.query(
      `insert into pgboss.schedule (name, key, cron, timezone, data, options)
       values ('platform.heartbeat', 'stale', '0 0 * * *', 'UTC', '{}', '{}')`,
    );
    const worker = await startJobWorker({
      connectionString: urlFor(testDb, 'app_platform'),
      queues: QUEUES,
      schedules: [],
      retiredSchedules: [{ queue: 'platform.heartbeat', key: 'stale' }],
      onError: () => undefined,
      onJobFailed: () => undefined,
      onSignals: () => undefined,
      handlers: { heartbeat: () => Promise.resolve(), notification: () => Promise.resolve() },
    });
    running.push(worker);
    const { rows } = await platform.query<{ name: string; key: string }>(
      'select name, key from pgboss.schedule order by name, key',
    );
    expect(rows.filter((r) => r.key === 'stale')).toEqual([]);
  });

  it("leaves another release's schedules alone, of a queue it knows or not; adds its own", async () => {
    const platform = pool('app_platform');
    // A newer release's queue and schedule, which this release does not know.
    const other = await bareBoss(testDb);
    try {
      await other.createQueue('platform.future_close');
      await other.schedule('platform.future_close', '0 0 * * *');
      await other.schedule('platform.heartbeat', '0 0 * * *', {}, { key: 'extra' });
    } finally {
      await other.stop({ graceful: false });
    }
    const worker = await startJobWorker({
      connectionString: urlFor(testDb, 'app_platform'),
      queues: QUEUES,
      schedules: [{ queue: QUEUES.heartbeat, cron: '* * * * *' }],
      onError: () => undefined,
      onJobFailed: () => undefined,
      onSignals: () => undefined,
      handlers: { heartbeat: () => Promise.resolve(), notification: () => Promise.resolve() },
    });
    running.push(worker);
    const { rows } = await platform.query<{ name: string; key: string }>(
      'select name, key from pgboss.schedule order by name, key',
    );
    // A newer release's schedules stay: on a queue this release does not know, and under another
    // key on one it knows. Only a schedule listed as retired is ever removed.
    expect(rows).toEqual([
      { name: 'platform.future_close', key: '' },
      { name: 'platform.heartbeat', key: '' },
      { name: 'platform.heartbeat', key: 'extra' },
    ]);
    await platform.query(
      `delete from pgboss.schedule where name = 'platform.future_close' or key = 'extra'`,
    );
  });

  it('stops once however many callers ask it to', async () => {
    const worker = await startJobWorker({
      connectionString: urlFor(testDb, 'app_platform'),
      queues: QUEUES,
      schedules: [],
      onError: () => undefined,
      onJobFailed: () => undefined,
      onSignals: () => undefined,
      handlers: { heartbeat: () => Promise.resolve(), notification: () => Promise.resolve() },
    });
    await expect(Promise.all([worker.stop(5_000), worker.stop(5_000)])).resolves.toEqual([
      undefined,
      undefined,
    ]);
  });

  it('a changed policy reaches a queue that already exists; the heartbeat keeps no dead letters', async () => {
    const platform = pool('app_platform');
    const start = () =>
      startJobWorker({
        connectionString: urlFor(testDb, 'app_platform'),
        queues: QUEUES,
        schedules: [],
        onError: () => undefined,
        onJobFailed: () => undefined,
        onSignals: () => undefined,
        handlers: { heartbeat: () => Promise.resolve(), notification: () => Promise.resolve() },
      });
    running.push(await start());
    await platform.query(
      `update pgboss.queue set retry_limit = 9, expire_seconds = 999 where name = 'platform.heartbeat'`,
    );
    running.push(await start());
    const { rows } = await platform.query<{
      retry_limit: number;
      expire_seconds: number;
      dead_letter: string | null;
    }>(
      `select retry_limit, expire_seconds, dead_letter from pgboss.queue where name = 'platform.heartbeat'`,
    );
    expect(rows).toEqual([{ retry_limit: 0, expire_seconds: 30, dead_letter: null }]);
    const dead = await platform.query(
      `select 1 from pgboss.queue where name = 'platform.heartbeat.dead'`,
    );
    expect(dead.rows).toEqual([]);
  });
});
