// The worker's configuration, read from env once at boot (ARCHITECTURE §13). An invalid setting
// stops the boot with a message that names the setting and the rule, never its value.

export interface WorkerConfig {
  readonly env: 'development' | 'test' | 'production';
  /** app_platform: pg-boss's tables and the platform's heartbeat. */
  readonly jobsDatabaseUrl: string;
}

export class WorkerConfigError extends Error {
  override readonly name = 'WorkerConfigError';
}

const ENVS = ['development', 'test', 'production'] as const;

function isPostgresUrl(value: string): boolean {
  return URL.canParse(value) && /^postgres(ql)?:$/.test(new URL(value).protocol);
}

export function loadWorkerConfig(env: Record<string, string | undefined>): WorkerConfig {
  const problems: string[] = [];
  // Required: an unset NODE_ENV must never quietly mean "not production".
  const nodeEnv = ENVS.find((e) => e === env.NODE_ENV);
  if (nodeEnv === undefined) problems.push(`- NODE_ENV: required, one of ${ENVS.join(', ')}`);
  const jobsDatabaseUrl = env.JOBS_DATABASE_URL ?? '';
  if (!isPostgresUrl(jobsDatabaseUrl)) {
    problems.push('- JOBS_DATABASE_URL: required, a postgres:// URL');
  }
  if (nodeEnv === undefined || problems.length > 0) {
    throw new WorkerConfigError(`invalid configuration:\n${problems.join('\n')}`);
  }
  return { env: nodeEnv, jobsDatabaseUrl };
}
