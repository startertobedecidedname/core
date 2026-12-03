// The env config schema and the production boot guards (ARCHITECTURE §13, GUARDRAILS §2.6).
import { describe, expect, it } from 'vitest';
import { assertBootable, bootGuardViolations, ConfigError, loadConfig } from '../src/config.js';

const LOCAL_DB = 'postgres://app_user@127.0.0.1:5433/platform';
const PROD_DB = 'postgres://app_user@db.example.invalid:5432/platform?sslmode=verify-full';

describe('loadConfig()', () => {
  it('reads a minimal development config, with defaults', () => {
    expect(loadConfig({ DATABASE_URL: LOCAL_DB })).toEqual({
      env: 'development',
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      databaseUrl: LOCAL_DB,
      trustProxy: [],
    });
  });

  it('reads every setting', () => {
    expect(
      loadConfig({
        NODE_ENV: 'production',
        HOST: '0.0.0.0',
        PORT: '8080',
        LOG_LEVEL: 'warn',
        DATABASE_URL: PROD_DB,
        TRUST_PROXY: '10.0.0.0/8, 192.0.2.7,loopback, 2001:db8::/32',
        BRAND_NAME: 'Example',
      }),
    ).toEqual({
      env: 'production',
      host: '0.0.0.0',
      port: 8080,
      logLevel: 'warn',
      databaseUrl: PROD_DB,
      trustProxy: ['10.0.0.0/8', '192.0.2.7', 'loopback', '2001:db8::/32'],
      brandName: 'Example',
    });
  });

  it('names every invalid setting, without echoing any value', () => {
    let error: unknown;
    try {
      loadConfig({ NODE_ENV: 'staging', PORT: 'eighty', DATABASE_URL: 'not a url secret-ish' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as Error).message;
    for (const key of ['NODE_ENV', 'PORT', 'DATABASE_URL']) expect(message).toContain(key);
    expect(message).not.toContain('secret-ish');
    expect(message).not.toContain('eighty');
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it.each(['-1', '65536', '1.5', 'x'])('refuses PORT=%s', (port) => {
    expect(() => loadConfig({ DATABASE_URL: LOCAL_DB, PORT: port })).toThrow(/PORT/);
  });

  it.each([
    'true',
    '*',
    '1',
    '2',
    'proxy.example.invalid',
    '10.0.0.0/33',
    '10.0.0.0/8/1',
    '::1/129',
  ])(
    'refuses TRUST_PROXY=%s (only addresses, CIDR ranges and named ranges are trusted)',
    (value) => {
      expect(() => loadConfig({ DATABASE_URL: LOCAL_DB, TRUST_PROXY: value })).toThrow(
        /TRUST_PROXY/,
      );
    },
  );
});

describe('production boot guards', () => {
  const prod = (overrides: Record<string, string> = {}) =>
    loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: PROD_DB,
      BRAND_NAME: 'Example',
      ...overrides,
    });

  it('accepts a production config without dev settings', () => {
    expect(bootGuardViolations(prod())).toEqual([]);
    expect(() => {
      assertBootable(prod());
    }).not.toThrow();
  });

  it('refuses a database connection without verified TLS', () => {
    for (const url of [
      'postgres://app_user@db.example.invalid:5432/platform',
      'postgres://app_user@db.example.invalid:5432/platform?sslmode=require',
      'postgres://app_user@db.example.invalid:5432/platform?sslmode=disable',
    ]) {
      expect(bootGuardViolations(prod({ DATABASE_URL: url })), url).toEqual([
        'DATABASE_URL must verify the server certificate (sslmode=verify-full or verify-ca)',
      ]);
    }
  });

  it('refuses the local development database', () => {
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
      const url = `postgres://app_user@${host}:5433/platform?sslmode=verify-full`;
      expect(bootGuardViolations(prod({ DATABASE_URL: url })), host).toEqual([
        'DATABASE_URL points at a local development database',
      ]);
    }
  });

  it('refuses debug and trace logging', () => {
    for (const level of ['debug', 'trace']) {
      expect(bootGuardViolations(prod({ LOG_LEVEL: level }))).toEqual([
        'LOG_LEVEL debug and trace are for development only',
      ]);
    }
  });

  it('refuses a missing brand name (no default brand ships in code)', () => {
    const config = loadConfig({ NODE_ENV: 'production', DATABASE_URL: PROD_DB });
    expect(bootGuardViolations(config)).toEqual(['BRAND_NAME is required in production']);
  });

  it('refuses to boot, naming every violation', () => {
    const config = prod({
      DATABASE_URL: 'postgres://app_user@127.0.0.1:5433/platform',
      LOG_LEVEL: 'debug',
    });
    expect(() => {
      assertBootable(config);
    }).toThrow(
      /boot guard.*\n.*verify the server certificate.*\n.*local development database.*\n.*LOG_LEVEL/s,
    );
  });

  it('does not apply the production guards to development and test', () => {
    for (const env of ['development', 'test']) {
      expect(
        bootGuardViolations(
          loadConfig({ NODE_ENV: env, DATABASE_URL: LOCAL_DB, LOG_LEVEL: 'debug' }),
        ),
      ).toEqual([]);
    }
  });
});
