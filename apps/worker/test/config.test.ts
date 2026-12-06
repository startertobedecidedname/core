import { describe, expect, it } from 'vitest';
import { loadWorkerConfig, WorkerConfigError } from '../src/config.js';
import { PREDEFINED_DANGEROUS, roleViolations, type RoleFacts } from '../src/worker.js';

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
    creates: false,
    setting: false,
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
    ['a role that may create objects', { creates: true }, 'may create database objects'],
    ['a tenancy setting on the connection', { setting: true }, 'carries a tenancy setting'],
  ])('refuses %s', (_what, facts, message) => {
    expect(roleViolations({ ...plain, ...facts }).join('; ')).toContain(message);
  });
});

describe('the predefined roles the worker refuses', () => {
  it('include the roles that reach other sessions, every table or the server', () => {
    expect(PREDEFINED_DANGEROUS).toEqual(
      expect.arrayContaining([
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
        'pg_checkpoint',
        'pg_create_subscription',
      ]),
    );
  });
});
