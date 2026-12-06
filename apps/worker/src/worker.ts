// Boots the worker: checks its database role, starts pg-boss with every handler and schedule (and
// the outbox relay), and returns a handle that stops it (running jobs first, then the connections).
import { closePool, createPool, TENANCY_SETTINGS_PRESENT_SQL } from '@platform/db';
import {
  QUEUES,
  RETIRED_SCHEDULES,
  SCHEDULES,
  startJobWorker,
  type Schedule,
  type WorkerSignals,
} from '@platform/jobs';
import { notificationChannels } from '@platform/notify';
import type pg from 'pg';
import type { WorkerConfig } from './config.js';
import { createHandlers } from './handlers.js';

/** A failure to report: a name and a message. Never job data. */
export type ReportError = (error: Error) => void;

export interface Worker {
  stop(timeoutMs?: number): Promise<void>;
}

// Postgres's predefined roles that read or write every table, reach the server's files and
// programs, maintain or lock any table, signal other sessions, or read their query text and the
// server's settings, whatever the grants. A role missing from this server's version (pg_maintain
// before Postgres 17) matches nothing.
export const PREDEFINED_DANGEROUS: readonly string[] = [
  'pg_read_all_data',
  'pg_write_all_data',
  'pg_execute_server_program',
  'pg_read_server_files',
  'pg_write_server_files',
  'pg_maintain',
  'pg_signal_backend',
  'pg_monitor',
  'pg_read_all_stats',
  'pg_read_all_settings',
  'pg_stat_scan_tables',
  'pg_checkpoint',
  'pg_create_subscription',
];

export interface RoleFacts {
  session_user: string;
  current_user: string;
  elevated: boolean;
  owns: boolean;
  predefined: boolean;
  /** May create objects: CREATE on the database or on a schema other than Postgres's own. */
  creates: boolean;
  /** The connection carries a tenancy setting (a connection option or a stored default). */
  setting: boolean;
}

export const ROLE_FACTS_SQL = `
  select session_user::text as session_user, current_user::text as current_user,
    exists (select 1 from pg_roles r
            where (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb
                   or r.rolreplication)
              and pg_has_role(current_user, r.oid, 'MEMBER')) as elevated,
    (exists (select 1 from pg_database d where d.datname = current_database()
             and pg_has_role(current_user, d.datdba, 'MEMBER'))
     or exists (select 1 from pg_namespace n where pg_has_role(current_user, n.nspowner, 'MEMBER')
                and n.nspname <> 'information_schema' and n.nspname !~ '^pg_')
     or exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where pg_has_role(current_user, c.relowner, 'MEMBER')
                  and n.nspname <> 'information_schema' and n.nspname !~ '^pg_')
     or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where pg_has_role(current_user, p.proowner, 'MEMBER')
                  and n.nspname <> 'information_schema' and n.nspname !~ '^pg_')) as owns,
    exists (select 1 from unnest($1::text[]) as d(name) join pg_roles r on r.rolname = d.name
            where pg_has_role(current_user, r.oid, 'MEMBER')) as predefined,
    (has_database_privilege(current_database(), 'CREATE')
     or exists (select 1 from pg_namespace n
                where n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
                  and has_schema_privilege(n.oid, 'CREATE'))) as creates,
    ${TENANCY_SETTINGS_PRESENT_SQL} as setting`;

/** Why the connected role is unfit for the worker; empty when it is app_platform and nothing more. */
export function roleViolations(facts: RoleFacts): string[] {
  const violations: string[] = [];
  if (facts.current_user !== 'app_platform') {
    violations.push(`the worker must connect as app_platform, not ${facts.current_user}`);
  }
  // A login that only SET ROLE to app_platform can SET ROLE back.
  if (facts.session_user !== facts.current_user) {
    violations.push(`the worker must log in as app_platform, not as ${facts.session_user}`);
  }
  if (facts.elevated) violations.push('the worker database role has elevated attributes');
  if (facts.owns) violations.push('the worker database role owns database objects');
  if (facts.predefined) {
    violations.push('the worker database role is a member of a predefined data or server role');
  }
  if (facts.creates) violations.push('the worker database role may create database objects');
  if (facts.setting) violations.push('the worker connection carries a tenancy setting');
  return violations;
}

/** Refuses to run as anything but a plain app_platform login (GUARDRAILS §2.6). */
export async function assertPlatformRole(db: Pick<pg.Pool, 'query'>): Promise<void> {
  const { rows } = await db.query<RoleFacts>(ROLE_FACTS_SQL, [[...PREDEFINED_DANGEROUS]]);
  const facts = rows[0];
  if (facts === undefined) throw new Error('the worker role check returned no row');
  const violations = roleViolations(facts);
  if (violations.length > 0) throw new Error(violations.join('; '));
}

export async function startWorker(
  config: WorkerConfig,
  options: {
    report: ReportError;
    /** The worker's signals (counts only): outbox totals and dead letters. */
    signals: (signals: WorkerSignals) => void;
    /** Tests only: a faster scheduler, and a schedule list of their own. */
    cronMonitorIntervalSeconds?: number;
    schedules?: readonly Schedule[];
  },
): Promise<Worker> {
  const platformDb = createPool({ connectionString: config.jobsDatabaseUrl, max: 4 });
  platformDb.on('error', options.report);
  try {
    await assertPlatformRole(platformDb);
    const jobs = await startJobWorker({
      connectionString: config.jobsDatabaseUrl,
      queues: QUEUES,
      handlers: createHandlers({
        platformDb,
        notifyChannels: notificationChannels(config.notify, fetch),
      }),
      schedules: options.schedules ?? SCHEDULES,
      retiredSchedules: RETIRED_SCHEDULES,
      onError: options.report,
      // The error is the sanitized one stored on the job: a name and a code, never its message.
      onJobFailed: (queue, error) => {
        const reported = new Error(`job failed on ${queue}: ${error.message}`);
        reported.name = error.name;
        options.report(reported);
      },
      onSignals: options.signals,
      ...(options.cronMonitorIntervalSeconds === undefined
        ? {}
        : { cronMonitorIntervalSeconds: options.cronMonitorIntervalSeconds }),
    });
    // One stop for every caller: SIGTERM and SIGINT may both arrive, and a pool ends only once.
    let stopping: Promise<void> | undefined;
    return {
      stop(timeoutMs) {
        stopping ??= (async () => {
          try {
            await jobs.stop(timeoutMs);
          } finally {
            await closePool(platformDb);
          }
        })();
        return stopping;
      },
    };
  } catch (error) {
    await closePool(platformDb);
    throw error;
  }
}
