// Boots the worker: checks its database role, starts pg-boss with every handler and schedule, and
// returns a handle that stops it (running jobs first, then the connections).
import { closePool, createPool } from '@platform/db';
import { QUEUES, SCHEDULES, startJobWorker } from '@platform/jobs';
import type pg from 'pg';
import type { WorkerConfig } from './config.js';
import { createHandlers } from './handlers.js';

/** A failure to report: a name and a message. Never job data. */
export type ReportError = (error: Error) => void;

export interface Worker {
  stop(timeoutMs?: number): Promise<void>;
}

/**
 * The worker connects as app_platform and nothing else: not a superuser, an owner or app_user. The
 * role is read from the server, so a URL that names another user is refused before pg-boss starts.
 */
export async function assertPlatformRole(db: Pick<pg.Pool, 'query'>): Promise<void> {
  const { rows } = await db.query<{ role: string; risky: boolean }>(
    `select current_user as role,
            exists (select 1 from pg_roles r
                    where (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb)
                      and pg_has_role(current_user, r.oid, 'MEMBER')) as risky`,
  );
  const row = rows[0];
  if (row?.role !== 'app_platform') {
    throw new Error(`the worker must connect as app_platform, not ${row?.role ?? 'unknown'}`);
  }
  if (row.risky) throw new Error('the worker database role has elevated attributes');
}

export async function startWorker(
  config: WorkerConfig,
  options: { report: ReportError; cronMonitorIntervalSeconds?: number },
): Promise<Worker> {
  const platformDb = createPool({ connectionString: config.jobsDatabaseUrl, max: 4 });
  platformDb.on('error', options.report);
  try {
    await assertPlatformRole(platformDb);
    const jobs = await startJobWorker({
      connectionString: config.jobsDatabaseUrl,
      queues: QUEUES,
      handlers: createHandlers({ platformDb }),
      schedules: SCHEDULES,
      onError: options.report,
      ...(options.cronMonitorIntervalSeconds === undefined
        ? {}
        : { cronMonitorIntervalSeconds: options.cronMonitorIntervalSeconds }),
    });
    return {
      async stop(timeoutMs) {
        try {
          await jobs.stop(timeoutMs);
        } finally {
          await closePool(platformDb);
        }
      },
    };
  } catch (error) {
    await closePool(platformDb);
    throw error;
  }
}
