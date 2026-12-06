// Migration 0006 (identity) on a database that already holds memberships. memberships has FORCE
// row-level security, and migrations run as its owner: unless the migration lifts FORCE, its
// statements see no rows, so a foreign key to users would be marked valid without checking any
// (ENGINEERING-LESSONS). These tests build a database at 0005, add rows as the superuser, then run
// the remaining migrations exactly as production does.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, dropDatabase, randomId, withAdmin } from '../src/admin.js';
import { MIGRATIONS_FOLDER } from '../src/migrate.js';
import { closePool, createPool } from '../src/pool.js';
import { roleUrl } from '../src/roles.js';

const { adminUrl, runId, scratchDir } = inject('platformDb');
const created: string[] = [];

afterAll(async () => {
  await withAdmin(adminUrl, async (client) => {
    for (const name of created) await dropDatabase(client, name);
  });
});

interface Journal {
  entries: { idx: number; tag: string }[];
}

/** A copy of the migrations folder that stops after `lastTag`. */
function migrationsUpTo(lastTag: string): string {
  const dir = path.join(scratchDir, `migrations-${lastTag}-${randomId(3)}`);
  mkdirSync(path.join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8'),
  ) as Journal;
  const last = journal.entries.findIndex((e) => e.tag === lastTag);
  if (last < 0) throw new Error(`no migration ${lastTag}`);
  const entries = journal.entries.slice(0, last + 1);
  for (const e of entries) {
    copyFileSync(path.join(MIGRATIONS_FOLDER, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  }
  writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  return dir;
}

async function migrateAsOwner(database: string, folder: string): Promise<void> {
  const pool = createPool({ connectionString: roleUrl(adminUrl, 'app_owner', database), max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: folder });
  } finally {
    await closePool(pool);
  }
}

async function asSuperuser<T>(database: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** A database at migration 0005 holding one business with one member in `role`. */
async function databaseWithMember(role: string): Promise<string> {
  const database = `pt_${runId}_m5_${randomId(3)}`;
  await withAdmin(adminUrl, (client) => createDatabase(client, database));
  created.push(database);
  await migrateAsOwner(database, migrationsUpTo('0005_jobs'));
  await asSuperuser(database, async (c) => {
    const business = randomUUID();
    await c.query(
      `insert into businesses (id, name, country, currency, timezone, locale)
       values ($1, 'Fixture Business', 'PT', 'EUR', 'Europe/Lisbon', 'pt-PT')`,
      [business],
    );
    await c.query(`insert into memberships (business_id, user_id, role) values ($1, $2, $3)`, [
      business,
      randomUUID(),
      role,
    ]);
  });
  return database;
}

/** The SQLSTATE the remaining migrations fail with, or 'ok'. */
async function migrateRest(database: string): Promise<string> {
  try {
    await migrateAsOwner(database, MIGRATIONS_FOLDER);
    return 'ok';
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.code ?? err.cause?.code ?? 'unknown';
  }
}

describe('migration 0006 on a database with memberships', () => {
  it('checks every existing membership against users: one for no account stops the migration', async () => {
    const database = await databaseWithMember('owner');
    expect(await migrateRest(database)).toBe('23503');
    // Nothing of 0006 stays: the migrations run in one transaction.
    const left = await asSuperuser(database, (c) =>
      c.query<{ n: string }>(`select count(*)::text as n from pg_class where relname = 'users'`),
    );
    expect(left.rows[0]?.n).toBe('0');
    // And memberships keeps FORCE row-level security: the lift inside 0006 rolled back with it.
    const force = await asSuperuser(database, (c) =>
      c.query<{ force: boolean }>(
        `select relforcerowsecurity as force from pg_class where oid = 'public.memberships'::regclass`,
      ),
    );
    expect(force.rows[0]?.force).toBe(true);
  });

  it('maps the old staff role to cashier instead of failing on it', async () => {
    // The member's account cannot exist before 0006, so the migration still stops, but at the
    // foreign key (23503), after the role conversion, not at the conversion (22P02).
    const database = await databaseWithMember('staff');
    expect(await migrateRest(database)).toBe('23503');
  });
});
