// The worker boots as a plain app_platform login only, registers every queue and the heartbeat
// schedule, and its heartbeat makes the scheduler readiness check pass.
import { roleUrl, type DbRole } from '@platform/db';
import { useTestDatabase } from '@platform/db/testing';
import { QUEUES, schedulerState } from '@platform/jobs';
import pg from 'pg';
import { inject, describe, expect, it } from 'vitest';
import { assertPlatformRole, startWorker } from '../src/worker.js';

const testDb = useTestDatabase();
const urlFor = (role: DbRole) => roleUrl(inject('platformDb').adminUrl, role, testDb.name);

describe('startWorker()', () => {
  it('as app_platform: creates every queue and dead-letter queue, and schedules the heartbeat', async () => {
    const errors: Error[] = [];
    const worker = await startWorker(
      { jobsDatabaseUrl: urlFor('app_platform') },
      { report: (e) => errors.push(e), signals: () => undefined },
    );
    try {
      const platform = testDb.pool('app_platform');
      // pg-boss's own queues (its scheduler's) are named __pgboss__*.
      const { rows } = await platform.query<{ name: string }>(
        `select name from pgboss.queue where name not like '\\_\\_pgboss\\_\\_%'`,
      );
      const expected = Object.values(QUEUES).flatMap((q) =>
        q.deadLetter === null ? [q.name] : [q.name, q.deadLetter],
      );
      expect(rows.map((r) => r.name).sort()).toEqual(expected.sort());
      const { rows: schedules } = await platform.query<{ name: string; cron: string }>(
        'select name, cron from pgboss.schedule',
      );
      expect(schedules).toEqual([{ name: 'platform.heartbeat', cron: '* * * * *' }]);
    } finally {
      await worker.stop(5_000);
    }
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it('beats: the scheduler readiness check passes once the heartbeat has run', async () => {
    const errors: Error[] = [];
    expect(await schedulerState(testDb.pool('app_user'))).toEqual({ status: 'never' });
    // Every second, so the test need not wait for the next minute.
    const worker = await startWorker(
      { jobsDatabaseUrl: urlFor('app_platform') },
      {
        report: (e) => errors.push(e),
        signals: () => undefined,
        cronMonitorIntervalSeconds: 1,
        schedules: [{ queue: QUEUES.heartbeat, cron: '* * * * * *', secondPrecision: true }],
      },
    );
    try {
      const deadline = performance.now() + 20_000;
      while ((await schedulerState(testDb.pool('app_user'))).status !== 'ok') {
        if (performance.now() > deadline) throw new Error('no heartbeat within 20 s');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } finally {
      await worker.stop(5_000);
    }
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it.each<DbRole>(['app_user', 'app_owner'])('refuses to start as %s', async (role) => {
    await expect(
      startWorker(
        { jobsDatabaseUrl: urlFor(role) },
        { report: () => undefined, signals: () => undefined },
      ),
    ).rejects.toThrow(`the worker must connect as app_platform, not ${role}`);
  });
});

describe('assertPlatformRole() on a live connection', () => {
  it('passes for a plain app_platform login', async () => {
    await expect(assertPlatformRole(testDb.pool('app_platform'))).resolves.toBeUndefined();
  });

  it('refuses a login that only set its role to app_platform', async () => {
    const admin = new URL(inject('platformDb').adminUrl);
    admin.pathname = `/${testDb.name}`;
    const client = new pg.Client({ connectionString: admin.toString() });
    await client.connect();
    try {
      await client.query('set role app_platform');
      await expect(assertPlatformRole(client)).rejects.toThrow('must log in as app_platform');
    } finally {
      await client.end();
    }
  });

  it('refuses a role that owns database objects', async () => {
    const client = await testDb.pool('app_owner').connect();
    try {
      await expect(assertPlatformRole(client)).rejects.toThrow('owns database objects');
    } finally {
      client.release();
    }
  });
});
