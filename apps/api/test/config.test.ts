// The env config schema and the production boot guards (ARCHITECTURE §13, GUARDRAILS §2.6).
import { describe, expect, it } from 'vitest';
import {
  assertBootable,
  bootGuardViolations,
  ConfigError,
  databasePoolOptions,
  loadConfig,
} from '../src/config.js';

const LOCAL_DB = 'postgres://app_user@127.0.0.1:5433/platform';
const PROD_DB = 'postgres://app_user@db.example.invalid:5432/platform?sslmode=verify-full';

describe('loadConfig()', () => {
  it('reads a minimal development config, with defaults', () => {
    expect(loadConfig({ NODE_ENV: 'development', DATABASE_URL: LOCAL_DB })).toEqual({
      env: 'development',
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      databaseUrl: LOCAL_DB,
      trustProxy: [],
      trustProxySet: false,
      unsafeEnv: [],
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
      trustProxySet: true,
      brandName: 'Example',
      unsafeEnv: [],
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
    expect(() => loadConfig({ NODE_ENV: 'development' })).toThrow(/DATABASE_URL/);
  });

  it('requires NODE_ENV: a missing one must never mean "not production"', () => {
    expect(() => loadConfig({ DATABASE_URL: LOCAL_DB })).toThrow(/NODE_ENV/);
  });

  it.each(['-1', '65536', '1.5', 'x', '', ' 80 ', '0x50', '1e3', '80.0'])(
    'refuses PORT=%j',
    (port) => {
      expect(() =>
        loadConfig({ NODE_ENV: 'development', DATABASE_URL: LOCAL_DB, PORT: port }),
      ).toThrow(/PORT/);
    },
  );

  it.each([
    'true',
    '*',
    '1',
    '2',
    'proxy.example.invalid',
    '10.0.0.0/33',
    '10.0.0.0/8/1',
    '::1/129',
    '0.0.0.0/0',
    '::/0',
    '10.0.0.0/7',
    '2001:db8::/15',
    '10.0.0.1/08',
    'fe80::1%eth0',
    '::ffff:0.0.0.0/96',
    '::ffff:0:0/96',
    '::ffff:10.0.0.0/100',
    '::ffff:10.0.0.1',
  ])(
    'refuses TRUST_PROXY=%s (only addresses, CIDR ranges and named ranges are trusted)',
    (value) => {
      expect(() =>
        loadConfig({ NODE_ENV: 'development', DATABASE_URL: LOCAL_DB, TRUST_PROXY: value }),
      ).toThrow(/TRUST_PROXY/);
    },
  );
});

describe('production boot guards', () => {
  const prod = (overrides: Record<string, string> = {}) =>
    loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: PROD_DB,
      BRAND_NAME: 'Example',
      TRUST_PROXY: 'none',
      ...overrides,
    });

  it('requires an explicit TRUST_PROXY in production: a list, or none', () => {
    const { TRUST_PROXY: _omit, ...unset } = {
      NODE_ENV: 'production',
      DATABASE_URL: PROD_DB,
      BRAND_NAME: 'Example',
      TRUST_PROXY: '',
    };
    expect(bootGuardViolations(loadConfig(unset))).toEqual([
      'TRUST_PROXY must be set in production: the proxy list, or none',
    ]);
    expect(bootGuardViolations(loadConfig({ ...unset, TRUST_PROXY: '' }))).toEqual([
      'TRUST_PROXY must be set in production: the proxy list, or none',
    ]);
    expect(prod({ TRUST_PROXY: 'none' }).trustProxy).toEqual([]);
    expect(bootGuardViolations(prod({ TRUST_PROXY: 'none' }))).toEqual([]);
    expect(prod({ TRUST_PROXY: '10.0.0.0/8' }).trustProxy).toEqual(['10.0.0.0/8']);
  });

  it('refuses a TRUST_PROXY with an empty entry: a list that names nothing is not set', () => {
    for (const value of [',', ' , , ', '10.0.0.1,', '10.0.0.1,,10.0.0.2']) {
      expect(() => prod({ TRUST_PROXY: value }), JSON.stringify(value)).toThrow(/TRUST_PROXY/);
    }
  });

  it('refuses none mixed with proxies', () => {
    expect(() => prod({ TRUST_PROXY: 'none, 10.0.0.1' })).toThrow(/TRUST_PROXY/);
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

  it('refuses the local development database, judged by the host the driver will use', () => {
    for (const url of [
      'postgres://app_user@127.0.0.1:5433/platform?sslmode=verify-full',
      'postgres://app_user@127.1:5433/platform?sslmode=verify-full',
      'postgres://app_user@localhost:5433/platform?sslmode=verify-full',
      'postgres://app_user@localhost.:5433/platform?sslmode=verify-full',
      'postgres://app_user@0.0.0.0:5433/platform?sslmode=verify-full',
      'postgres://app_user@[::1]:5433/platform?sslmode=verify-full',
      'postgres://app_user@[::ffff:127.0.0.1]:5433/platform?sslmode=verify-full',
      'postgres:///platform?sslmode=verify-full',
      'postgres://app_user@db.example.invalid/platform?sslmode=verify-full&host=localhost',
      'postgres://app_user@db.example.invalid/platform?sslmode=verify-full&host=/var/run/postgresql',
    ]) {
      expect(bootGuardViolations(prod({ DATABASE_URL: url })), url).toContain(
        'DATABASE_URL points at a local development database',
      );
    }
  });

  it('refuses a URL that repeats a setting or sets ssl directly (the driver reads the last one)', () => {
    for (const url of [
      `${PROD_DB}&sslmode=disable`,
      `${PROD_DB}&sslmode=no-verify`,
      `${PROD_DB}&ssl=false`,
      `${PROD_DB}&host=db.example.invalid&host=db.example.invalid`,
    ]) {
      expect(bootGuardViolations(prod({ DATABASE_URL: url })), url).toContain(
        'DATABASE_URL must give each setting once and must not set ssl directly',
      );
    }
  });

  it('refuses PORT=0 (a random port) in production', () => {
    expect(bootGuardViolations(prod({ PORT: '0' }))).toEqual([
      'PORT 0 (a random port) is for tests only',
    ]);
  });

  it('refuses the development placeholder brand name, in any case', () => {
    for (const name of ['Platform', 'platform', 'PLATFORM']) {
      expect(bootGuardViolations(prod({ BRAND_NAME: name })), name).toEqual([
        'BRAND_NAME is the development placeholder',
      ]);
    }
  });

  it('refuses LOG_LEVEL silent or fatal in production: request errors would never be logged', () => {
    for (const level of ['silent', 'fatal']) {
      expect(bootGuardViolations(prod({ LOG_LEVEL: level }))).toEqual([
        `LOG_LEVEL ${level} would hide every request error in production`,
      ]);
    }
  });

  it('refuses DATABASE_URL parameters that would lift the bounded waits or switch the role', () => {
    for (const param of [
      'statement_timeout=0',
      'idle_in_transaction_session_timeout=0',
      'options=-c%20role%3Dapp_owner',
      'connectionTimeoutMillis=0',
    ]) {
      expect(bootGuardViolations(prod({ DATABASE_URL: `${PROD_DB}&${param}` })), param).toEqual([
        'DATABASE_URL may set only host, sslmode, sslrootcert, sslcert, sslkey and application_name',
      ]);
    }
    expect(bootGuardViolations(prod({ DATABASE_URL: `${PROD_DB}&application_name=api` }))).toEqual(
      [],
    );
  });

  it('refuses NODE_TLS_REJECT_UNAUTHORIZED other than 1, and PGOPTIONS, in production', () => {
    for (const value of ['0', '', 'false']) {
      expect(bootGuardViolations(prod({ NODE_TLS_REJECT_UNAUTHORIZED: value })), value).toEqual([
        'NODE_TLS_REJECT_UNAUTHORIZED must be unset or 1: it turns off certificate checks',
      ]);
    }
    expect(bootGuardViolations(prod({ NODE_TLS_REJECT_UNAUTHORIZED: '1' }))).toEqual([]);
    expect(bootGuardViolations(prod({ PGOPTIONS: '-c role=app_owner' }))).toEqual([
      'PGOPTIONS must not be set in production',
    ]);
  });

  it('refuses debug and trace logging', () => {
    for (const level of ['debug', 'trace']) {
      expect(bootGuardViolations(prod({ LOG_LEVEL: level }))).toEqual([
        'LOG_LEVEL debug and trace are for development only',
      ]);
    }
  });

  it('refuses a missing brand name (no default brand ships in code)', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: PROD_DB,
      TRUST_PROXY: 'none',
    });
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

describe('databasePoolOptions()', () => {
  it('bounds every wait: connecting, each statement, and an idle open transaction', () => {
    const config = loadConfig({ NODE_ENV: 'development', DATABASE_URL: LOCAL_DB });
    expect(databasePoolOptions(config)).toEqual({
      connectionString: LOCAL_DB,
      max: 10,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 30_000,
      idle_in_transaction_session_timeout: 60_000,
    });
  });
});
