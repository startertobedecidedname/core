// The worker's configuration, read from env once at boot (ARCHITECTURE §13). An invalid setting
// stops the boot with a message that names the setting and the rule, never its value. Every
// problem is reported at once.
//
// NODE_ENV is required (development, test or production): an unset one must never quietly mean
// "not production". The notification settings are read here too (product-lead ruling: boot-time
// in the worker, fail closed): outside development and test the worker refuses to boot without a
// real email provider (packages/notify, readNotifyWorkerConfig).
import { readNotifyWorkerConfig, type NotifyWorkerConfig } from '@platform/notify';

export interface WorkerConfig {
  /** app_platform: pg-boss's tables, the outbox relay, the heartbeat and notification delivery. */
  readonly jobsDatabaseUrl: string;
  /** The notification channels' settings (the email provider). */
  readonly notify: NotifyWorkerConfig;
}

export class WorkerConfigError extends Error {
  override readonly name = 'WorkerConfigError';
}

const ENVIRONMENTS = new Set(['development', 'test', 'production']);

function isPostgresUrl(value: string): boolean {
  return URL.canParse(value) && /^postgres(ql)?:$/.test(new URL(value).protocol);
}

export function loadWorkerConfig(env: Record<string, string | undefined>): WorkerConfig {
  const problems: string[] = [];
  if (env.NODE_ENV === undefined || !ENVIRONMENTS.has(env.NODE_ENV)) {
    problems.push('NODE_ENV: required, one of development, test, production');
  }
  const jobsDatabaseUrl = env.JOBS_DATABASE_URL ?? '';
  if (!isPostgresUrl(jobsDatabaseUrl)) {
    problems.push('JOBS_DATABASE_URL: required, a postgres:// URL');
  }
  const notify = readNotifyWorkerConfig(env);
  problems.push(...notify.problems);
  if (problems.length > 0 || notify.config === undefined) {
    throw new WorkerConfigError(
      `invalid configuration:\n${problems.map((p) => `- ${p}`).join('\n')}`,
    );
  }
  return { jobsDatabaseUrl, notify: notify.config };
}
