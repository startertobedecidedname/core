// ROADMAP P0-12: "a stalled scheduler fails /ready". The API's GET /ready (P0-09) takes named
// readiness checks; schedulerReadiness() is one. Here the real API app runs with it, and the real
// worker makes it pass.
import { buildApp } from '@platform/api';
import { roleUrl, type DbRole } from '@platform/db';
import { useTestDatabase } from '@platform/db/testing';
import { QUEUES, schedulerReadiness } from '@platform/jobs';
import { inject, describe, expect, it } from 'vitest';
import { startWorker } from '../src/worker.js';

/** The local stub email provider: these tests are about booting, not sending. */
const STUB_NOTIFY = { email: { provider: 'stub' } } as const;

const testDb = useTestDatabase();
const urlFor = (role: DbRole) => roleUrl(inject('platformDb').adminUrl, role, testDb.name);

async function ready() {
  const app = await buildApp({
    config: { logLevel: 'silent', trustProxy: [] },
    readiness: { scheduler: schedulerReadiness(testDb.pool('app_user')) },
  });
  try {
    const response = await app.inject({ method: 'GET', url: '/ready' });
    return { status: response.statusCode, body: response.json<unknown>() };
  } finally {
    await app.close();
  }
}

describe('GET /ready with the scheduler check', () => {
  it('fails while the scheduler has never beaten', async () => {
    expect(await ready()).toMatchObject({
      status: 503,
      body: { code: 'not_ready', details: { checks: { scheduler: 'failed' } } },
    });
  });

  it('passes once the worker has beaten, and fails again when the beat goes stale', async () => {
    const worker = await startWorker(
      { jobsDatabaseUrl: urlFor('app_platform'), notify: STUB_NOTIFY },
      {
        report: (e) => {
          throw e;
        },
        signals: () => undefined,
        cronMonitorIntervalSeconds: 1,
        schedules: [{ queue: QUEUES.heartbeat, cron: '* * * * * *', secondPrecision: true }],
      },
    );
    try {
      const deadline = performance.now() + 20_000;
      while ((await ready()).status !== 200) {
        if (performance.now() > deadline) throw new Error('/ready never passed');
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      expect(await ready()).toEqual({
        status: 200,
        body: { status: 'ready', checks: { scheduler: 'ok' } },
      });
    } finally {
      await worker.stop(5_000);
    }
    // The scheduler stops; its last beat ages past the limit.
    await testDb
      .pool('app_owner')
      .query(`update worker_heartbeats set beat_at = now() - interval '181 seconds'`);
    expect((await ready()).status).toBe(503);
  });
});
