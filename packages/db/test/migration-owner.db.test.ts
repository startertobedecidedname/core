// Migration 0000 revokes PUBLIC's privileges. REVOKE by a role that does not own the object only
// warns, so on a database that app_owner does not own it would "succeed" and change nothing.
// The migration must refuse instead.
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { dropDatabase, withAdmin } from '../src/admin.js';
import { runMigrations } from '../src/migrate.js';
import { roleUrl } from '../src/roles.js';

const { adminUrl, runId } = inject('platformDb');

describe('migration 0000 ownership guard', () => {
  it('refuses to run on a database that app_owner does not own', async () => {
    const name = `pt_${runId}_notowned`;
    const db = pg.escapeIdentifier(name);
    await withAdmin(adminUrl, async (client) => {
      await client.query(`create database ${db} owner postgres`);
      await client.query(`grant create, connect on database ${db} to app_owner`);
    });
    try {
      await expect(runMigrations(roleUrl(adminUrl, 'app_owner', name))).rejects.toThrow(/must own/);
    } finally {
      await withAdmin(adminUrl, (client) => dropDatabase(client, name));
    }
  });
});
