// Database helpers for the notify tests: read a table inside one business's context as a given role
// (RLS is forced, even on the owner), or scan the whole file database as the superuser.
import type { DbRole } from '@platform/db';
import type { TestDatabase } from '@platform/db/testing';
import pg from 'pg';
import { inject } from 'vitest';

export async function queryIn<T extends pg.QueryResultRow>(
  testDb: TestDatabase,
  role: DbRole,
  businessId: string,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = await testDb.pool(role).connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.business_id', $1, true)`, [businessId]);
    const { rows } = await client.query<T>(text, params);
    await client.query('commit');
    return rows;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Runs `text` on this file's database as the superuser (whole-table scans for the tests only). */
export async function asSuperuser<T extends pg.QueryResultRow>(
  testDb: TestDatabase,
  text: string,
): Promise<T[]> {
  const url = new URL(inject('platformDb').adminUrl);
  url.pathname = `/${testDb.name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}
