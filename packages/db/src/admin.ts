// Superuser-side helpers for local and test databases: roles, creating, cloning and dropping
// databases. Never used by application code.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import {
  assertDatabaseName,
  assertLocalCluster,
  defaultAdminUrl,
  describeServer,
} from './roles.js';

const ROLES_SQL = path.resolve(import.meta.dirname, '../sql/roles.sql');

// Session advisory lock that serialises role creation and database cloning across test workers
// and concurrent runs. CREATE DATABASE ... TEMPLATE fails if another session is using the template.
const ADMIN_LOCK_KEY = 7_340_001;

/** A random id drawn from [a-z0-9] only, safe inside a database name. */
export function randomId(bytes = 5): string {
  return randomBytes(bytes).toString('hex');
}

export async function withAdmin<T>(adminUrl: string, fn: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: adminUrl });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `Cannot connect to Postgres at ${describeServer(adminUrl)}. Start it with \`pnpm db:up\`, ` +
        `or set DATABASE_ADMIN_URL. (${(error as Error).message})`,
      { cause: error },
    );
  }
  try {
    // On the default local URL, check that the server really is the platform's Compose database
    // before doing superuser work there: the port may belong to another project's Postgres.
    if (adminUrl === defaultAdminUrl()) {
      const { rows } = await client.query<{ name: string }>(
        "select current_setting('cluster_name') as name",
      );
      assertLocalCluster(rows[0]?.name ?? '', describeServer(adminUrl));
    }
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function locked<T>(client: pg.Client, fn: () => Promise<T>): Promise<T> {
  await client.query('select pg_advisory_lock($1)', [ADMIN_LOCK_KEY]);
  try {
    return await fn();
  } finally {
    await client.query('select pg_advisory_unlock($1)', [ADMIN_LOCK_KEY]);
  }
}

/** Creates or re-asserts the four application roles. Idempotent. */
export async function ensureRoles(client: pg.Client): Promise<void> {
  const sql = readFileSync(ROLES_SQL, 'utf8');
  await locked(client, () => client.query(sql));
}

/** Creates a database owned by app_owner, empty or cloned from `template`. */
export async function createDatabase(
  client: pg.Client,
  name: string,
  options: { template?: string } = {},
): Promise<void> {
  const db = pg.escapeIdentifier(assertDatabaseName(name));
  const template = options.template
    ? pg.escapeIdentifier(assertDatabaseName(options.template))
    : 'template0';
  await locked(client, () =>
    client.query(`create database ${db} owner app_owner template ${template} encoding 'UTF8'`),
  );
  // Database privileges are not copied from the template: apply the ones migration 0000 sets.
  await client.query(`revoke all on database ${db} from public`);
  await client.query(
    `grant connect on database ${db} to app_user, app_platform, app_marketplace, app_auth`,
  );
}

export async function dropDatabase(client: pg.Client, name: string): Promise<void> {
  const db = pg.escapeIdentifier(assertDatabaseName(name));
  await client.query(`drop database if exists ${db} with (force)`);
}

/**
 * Drops the databases whose names start with `prefix`. The prefix must carry a run id exactly as
 * randomId() makes it (`pt_<10 hex>_`), so only that run's databases can match.
 */
export async function dropRunDatabases(client: pg.Client, prefix: string): Promise<string[]> {
  if (!/^pt_[0-9a-f]{10}_$/.test(prefix)) {
    throw new Error(`refusing to drop databases with prefix "${prefix}": it carries no run id`);
  }
  const { rows } = await client.query<{ datname: string }>(
    'select datname from pg_database where starts_with(datname, $1)',
    [prefix],
  );
  for (const { datname } of rows) await dropDatabase(client, datname);
  return rows.map((r) => r.datname);
}
