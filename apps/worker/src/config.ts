// The worker's configuration, read from env once at boot (ARCHITECTURE §13). An invalid setting
// stops the boot with a message that names the setting and the rule, never its value.

export interface WorkerConfig {
  /** app_platform: pg-boss's tables, the outbox relay and the heartbeat. */
  readonly jobsDatabaseUrl: string;
}

export class WorkerConfigError extends Error {
  override readonly name = 'WorkerConfigError';
}

function isPostgresUrl(value: string): boolean {
  return URL.canParse(value) && /^postgres(ql)?:$/.test(new URL(value).protocol);
}

export function loadWorkerConfig(env: Record<string, string | undefined>): WorkerConfig {
  const jobsDatabaseUrl = env.JOBS_DATABASE_URL ?? '';
  if (!isPostgresUrl(jobsDatabaseUrl)) {
    throw new WorkerConfigError(
      'invalid configuration:\n- JOBS_DATABASE_URL: required, a postgres:// URL',
    );
  }
  return { jobsDatabaseUrl };
}
