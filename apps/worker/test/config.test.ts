import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadWorkerConfig, WorkerConfigError } from '../src/config.js';
import { PREDEFINED_DANGEROUS, roleViolations, type RoleFacts } from '../src/worker.js';

const URL_OK = 'postgres://app_platform@127.0.0.1:5432/platform';

const DEV = { NODE_ENV: 'development', JOBS_DATABASE_URL: URL_OK };
/** A fictional key, random per run (never a literal: the secret scan rightly flags one). */
const EMAIL_KEY = `fixture_${randomBytes(12).toString('hex')}`;
const PROVIDER = { NOTIFY_EMAIL_API_KEY: EMAIL_KEY, NOTIFY_EMAIL_FROM: 'sender@example.com' };

describe('loadWorkerConfig()', () => {
  it('reads JOBS_DATABASE_URL and the notification settings', () => {
    expect(loadWorkerConfig(DEV)).toEqual({
      jobsDatabaseUrl: URL_OK,
      notify: { email: { provider: 'stub' } },
    });
    const prod = loadWorkerConfig({ ...DEV, NODE_ENV: 'production', ...PROVIDER });
    expect(prod.notify.email.provider).toBe('resend');
  });

  it('requires a postgres URL, and never prints the value', () => {
    for (const value of [undefined, '', 'http://x', 'secret-value']) {
      const attempt = () => loadWorkerConfig({ ...DEV, JOBS_DATABASE_URL: value });
      expect(attempt).toThrow(WorkerConfigError);
      expect(attempt).toThrow('JOBS_DATABASE_URL');
      if (value) expect(attempt).not.toThrow(value);
    }
  });
});

// Product-lead ruling: the notification settings are read at boot, in the worker, and fail closed.
describe('loadWorkerConfig(): notifications fail closed', () => {
  it('requires NODE_ENV: an unset or unknown one never means "not production"', () => {
    for (const NODE_ENV of [undefined, '', 'staging', 'Production']) {
      const attempt = () => loadWorkerConfig({ ...DEV, NODE_ENV });
      expect(attempt).toThrow(WorkerConfigError);
      expect(attempt).toThrow('NODE_ENV');
    }
  });

  it('refuses to boot in production without an email provider, naming both settings', () => {
    const attempt = () => loadWorkerConfig({ ...DEV, NODE_ENV: 'production' });
    expect(attempt).toThrow(WorkerConfigError);
    expect(attempt).toThrow('NOTIFY_EMAIL_API_KEY');
    expect(attempt).toThrow('NOTIFY_EMAIL_FROM');
  });

  it('refuses half a provider anywhere, and never prints the key', () => {
    for (const NODE_ENV of ['development', 'test', 'production']) {
      const attempt = () => loadWorkerConfig({ ...DEV, NODE_ENV, NOTIFY_EMAIL_API_KEY: EMAIL_KEY });
      expect(attempt).toThrow('NOTIFY_EMAIL_FROM');
      expect(attempt).not.toThrow(EMAIL_KEY);
    }
  });

  it('reports every problem at once', () => {
    const attempt = () => loadWorkerConfig({ NODE_ENV: 'production' });
    expect(attempt).toThrow('JOBS_DATABASE_URL');
    expect(attempt).toThrow('NOTIFY_EMAIL_API_KEY');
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
