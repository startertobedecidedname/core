// The worker boots as app_platform only, registers every queue and the heartbeat schedule, and its
// heartbeat makes the scheduler readiness check pass.
import { roleUrl, type DbRole } from '@platform/db';
import { useTestDatabase } from '@platform/db/testing';
import { PGBOSS_SCHEMA, QUEUES, schedulerState } from '@platform/jobs';
import { PgBoss } from 'pg-boss';
import { inject, describe, expect, it } from 'vitest';
import { startWorker } from '../src/worker.js';

const testDb = useTestDatabase();
const urlFor = (role: DbRole) => roleUrl(inject('platformDb').adminUrl, role, testDb.name);

describe('startWorker()', () => {
  it('as app_platform: creates every queue and dead-letter queue, and beats', async () => {
    const errors: Error[] = [];
    const worker = await startWorker(
      { env: 'test', jobsDatabaseUrl: urlFor('app_platform') },
      { report: (e) => errors.push(e), cronMonitorIntervalSeconds: 1 },
    );
    try {
      const { rows } = await testDb
        .pool('app_platform')
        .query<{ name: string }>('select name from pgboss.queue order by name');
      const expected = Object.values(QUEUES).flatMap((q) => [q.name, q.deadLetter]);
      expect(rows.map((r) => r.name)).toEqual(expect.arrayContaining(expected));
      const { rows: schedules } = await testDb
        .pool('app_platform')
        .query<{ name: string; cron: string }>('select name, cron from pgboss.schedule');
      expect(schedules).toEqual([{ name: 'platform.heartbeat', cron: '* * * * *' }]);
      // The minute schedule's next occurrence can be a minute away, so send one heartbeat job now,
      // as the scheduler would, and wait for its handler to record the beat /ready reads.
      expect(await schedulerState(testDb.pool('app_user'))).toEqual({ status: 'never' });
      const sender = new PgBoss({
        connectionString: urlFor('app_platform'),
        schema: PGBOSS_SCHEMA,
        migrate: false,
        createSchema: false,
        supervise: false,
        schedule: false,
        registerInstance: false,
      });
      await sender.start();
      try {
        await sender.send(QUEUES.heartbeat.name, {});
      } finally {
        await sender.stop({ graceful: false });
      }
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
      startWorker({ env: 'test', jobsDatabaseUrl: urlFor(role) }, { report: () => undefined }),
    ).rejects.toThrow(`the worker must connect as app_platform, not ${role}`);
  });
});
