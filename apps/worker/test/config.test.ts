import { describe, expect, it } from 'vitest';
import { loadWorkerConfig, WorkerConfigError } from '../src/config.js';
import { roleViolations, type RoleFacts } from '../src/worker.js';

const URL_OK = 'postgres://app_platform@127.0.0.1:5432/platform';

describe('loadWorkerConfig()', () => {
  it('reads JOBS_DATABASE_URL', () => {
    expect(loadWorkerConfig({ JOBS_DATABASE_URL: URL_OK })).toEqual({ jobsDatabaseUrl: URL_OK });
  });

  it('requires a postgres URL, and never prints the value', () => {
    for (const value of [undefined, '', 'http://x', 'secret-value']) {
      const attempt = () => loadWorkerConfig({ JOBS_DATABASE_URL: value });
      expect(attempt).toThrow(WorkerConfigError);
      expect(attempt).toThrow('JOBS_DATABASE_URL');
      if (value) expect(attempt).not.toThrow(value);
    }
  });
});

describe('roleViolations()', () => {
  const plain: RoleFacts = {
    session_user: 'app_platform',
    current_user: 'app_platform',
    elevated: false,
    owns: false,
    predefined: false,
  };

  it('accepts a plain app_platform login', () => {
    expect(roleViolations(plain)).toEqual([]);
  });

  it.each<[string, Partial<RoleFacts>, string]>([
    ['another role', { current_user: 'app_user', session_user: 'app_user' }, 'not app_user'],
    ['a login that set its role', { session_user: 'postgres' }, 'log in as app_platform'],
    ['elevated attributes', { elevated: true }, 'elevated attributes'],
    ['an owner', { owns: true }, 'owns database objects'],
    ['a predefined data role', { predefined: true }, 'predefined data or server role'],
  ])('refuses %s', (_what, facts, message) => {
    expect(roleViolations({ ...plain, ...facts }).join('; ')).toContain(message);
  });
});
