import { describe, expect, it } from 'vitest';
import { loadWorkerConfig, WorkerConfigError } from '../src/config.js';

const URL_OK = 'postgres://app_platform@127.0.0.1:5432/platform';

describe('loadWorkerConfig()', () => {
  it('reads NODE_ENV and JOBS_DATABASE_URL', () => {
    expect(loadWorkerConfig({ NODE_ENV: 'production', JOBS_DATABASE_URL: URL_OK })).toEqual({
      env: 'production',
      jobsDatabaseUrl: URL_OK,
    });
  });

  it('requires NODE_ENV: unset never means "not production"', () => {
    expect(() => loadWorkerConfig({ JOBS_DATABASE_URL: URL_OK })).toThrow(WorkerConfigError);
    expect(() => loadWorkerConfig({ NODE_ENV: 'prod', JOBS_DATABASE_URL: URL_OK })).toThrow(
      'NODE_ENV',
    );
  });

  it('requires a postgres URL, and never prints the value', () => {
    for (const value of [undefined, '', 'http://x', 'secret-value']) {
      const attempt = () => loadWorkerConfig({ NODE_ENV: 'test', JOBS_DATABASE_URL: value });
      expect(attempt).toThrow('JOBS_DATABASE_URL');
      if (value) expect(attempt).not.toThrow(value);
    }
  });
});
