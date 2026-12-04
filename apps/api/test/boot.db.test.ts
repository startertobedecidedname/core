// Booting the server against a database built from the migrations: the production boot guard and
// the database-role guard refuse to start (GUARDRAILS §2.6), and a sound config serves /ready.
import { roleUrl } from '@platform/db';
import { useTestDatabase } from '@platform/db/testing';
import pg from 'pg';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { databasePoolOptions, loadConfig } from '../src/config.js';
import { createPool, startServer, type RunningServer } from '../src/server.js';

const testDb = useTestDatabase();
const { adminUrl } = inject('platformDb');
const running: RunningServer[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()));
});

const urlFor = (role: 'app_user' | 'app_owner') => roleUrl(adminUrl, role, testDb.name);
const env = (overrides: Record<string, string>) => ({
  NODE_ENV: 'test',
  PORT: '0',
  LOG_LEVEL: 'silent',
  DATABASE_URL: urlFor('app_user'),
  ...overrides,
});

/** How many connections app_user holds to the test database right now. */
async function appUserConnections(): Promise<number> {
  const url = new URL(adminUrl);
  url.pathname = `/${testDb.name}`;
  const admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from pg_stat_activity
       where datname = current_database() and usename = 'app_user'`,
    );
    return rows[0]?.n ?? 0;
  } finally {
    await admin.end();
  }
}

describe('startServer()', () => {
  it('boots as app_user and serves /ready with the database check', async () => {
    const server = await startServer(env({}));
    running.push(server);
    const res = await server.app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { database: 'ok' } });
  });

  it('refuses a production boot with a dev setting (the local database, no TLS), before connecting', async () => {
    await expect(startServer(env({ NODE_ENV: 'production' }))).rejects.toThrow(
      /boot guard[\s\S]*verify the server certificate[\s\S]*local development database/,
    );
  });

  it('runs the production guards before connecting anywhere', async () => {
    // An unresolvable host: if startServer connected first, this would fail with a DNS error.
    await expect(
      startServer(
        env({
          NODE_ENV: 'production',
          BRAND_NAME: 'Example',
          DATABASE_URL: 'postgres://app_user@db.example.invalid:5432/platform',
        }),
      ),
    ).rejects.toThrow(/production boot guard[\s\S]*verify the server certificate/);
  });

  it('survives the database closing an idle connection, and stays ready', async () => {
    const server = await startServer(env({}));
    running.push(server);
    expect((await server.app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
    const url = new URL(adminUrl);
    url.pathname = `/${testDb.name}`;
    const admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
    try {
      const { rowCount } = await admin.query(
        `select pg_terminate_backend(pid) from pg_stat_activity
         where datname = current_database() and usename = 'app_user'`,
      );
      expect(rowCount).toBeGreaterThan(0);
    } finally {
      await admin.end();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await server.app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
  });

  it('closes everything it opened when it cannot listen', async () => {
    const first = await startServer(env({}));
    running.push(first);
    const port = new URL(first.address).port;
    const before = await appUserConnections();
    await expect(startServer(env({ PORT: port }))).rejects.toThrow(/EADDRINUSE/);
    expect(await appUserConnections()).toBe(before);
  });

  it('refuses to boot as a role that owns the database (or its schema or tables: it could bypass RLS)', async () => {
    await expect(startServer(env({ DATABASE_URL: urlFor('app_owner') }))).rejects.toThrow(
      /database role guard[\s\S]*owns/,
    );
  });

  it('refuses to boot as a superuser', async () => {
    const url = new URL(adminUrl);
    url.pathname = `/${testDb.name}`;
    await expect(startServer(env({ DATABASE_URL: url.toString() }))).rejects.toThrow(
      /database role guard[\s\S]*superuser/,
    );
  });

  it('refuses an invalid config', async () => {
    await expect(startServer(env({ PORT: 'x' }))).rejects.toThrow(/PORT/);
  });
});

describe('database pool options', () => {
  it('survives the database ending a checked-out connection mid-transaction', async () => {
    const errors: string[] = [];
    const pool = createPool(loadConfig(env({})), (_error, message) => errors.push(message));
    const client = await pool.connect();
    try {
      const pid = (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]
        ?.pid;
      await client.query('begin');
      // As the idle-transaction timeout (or a failover) would: the server ends this session.
      // Without the per-client listener, the 'error' event is an uncaught exception that fails
      // this run.
      const url = new URL(adminUrl);
      url.pathname = `/${testDb.name}`;
      const admin = new pg.Client({ connectionString: url.toString() });
      await admin.connect();
      try {
        await admin.query('select pg_terminate_backend($1)', [pid]);
      } finally {
        await admin.end();
      }
      await expect(client.query('select 1')).rejects.toThrow();
      expect(errors).toContain('database connection failed while in use');
    } finally {
      client.release(true);
      await pool.end();
    }
  });

  it('sets the statement and idle-transaction timeouts on every connection', async () => {
    const pool = new pg.Pool(databasePoolOptions(loadConfig(env({}))));
    try {
      const { rows } = await pool.query<{ s: string; i: string }>(
        `select current_setting('statement_timeout') as s,
                current_setting('idle_in_transaction_session_timeout') as i`,
      );
      expect(rows[0]).toEqual({ s: '30s', i: '1min' });
    } finally {
      await pool.end();
    }
  });
});
