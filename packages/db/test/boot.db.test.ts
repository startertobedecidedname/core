// The boot-time database role check (GUARDRAILS §2.6): the app must connect as a role that RLS
// applies to.
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { databaseRoleViolations, pingDatabase } from '../src/boot.js';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

async function asAdmin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(inject('platformDb').adminUrl);
  url.pathname = `/${testDb.name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

describe('databaseRoleViolations()', () => {
  it('accepts app_user', async () => {
    expect(await databaseRoleViolations(testDb.pool('app_user'))).toEqual([]);
    await expect(pingDatabase(testDb.pool('app_user'))).resolves.toBeUndefined();
  });

  it('refuses app_owner, which owns the schema (and every table in it)', async () => {
    const violations = await databaseRoleViolations(testDb.pool('app_owner'));
    expect(violations).toContain('the database role owns the public schema');
  });

  it('refuses a role that owns a table in public', async () => {
    const owner = testDb.pool('app_owner');
    await owner.query('create table boot_probe (id int)');
    try {
      expect(await databaseRoleViolations(owner)).toContain(
        'the database role owns tables in the public schema',
      );
    } finally {
      await owner.query('drop table boot_probe');
    }
  });

  it('refuses a superuser', async () => {
    const violations = await asAdmin((c) => databaseRoleViolations(c));
    expect(violations).toContain('the database role is (or can become) a superuser');
  });

  it('refuses a role that is a member of an owner (it could SET ROLE)', async () => {
    const role = `pt_member_${String(Date.now())}`;
    await asAdmin(async (c) => {
      await c.query(`create role ${role} login in role app_owner`);
    });
    try {
      const url = new URL(inject('platformDb').adminUrl);
      url.username = role;
      url.password = '';
      url.pathname = `/${testDb.name}`;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      try {
        expect(await databaseRoleViolations(client)).toContain(
          'the database role owns the public schema',
        );
      } finally {
        await client.end();
      }
    } finally {
      await asAdmin((c) => c.query(`drop role ${role}`));
    }
  });

  it('refuses a role with BYPASSRLS', async () => {
    const role = `pt_bypass_${String(Date.now())}`;
    await asAdmin(async (c) => {
      await c.query(`create role ${role} login bypassrls`);
      await c.query(`grant connect on database "${testDb.name}" to ${role}`);
    });
    try {
      const url = new URL(inject('platformDb').adminUrl);
      url.username = role;
      url.password = '';
      url.pathname = `/${testDb.name}`;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      try {
        expect(await databaseRoleViolations(client)).toEqual([
          'the database role can bypass row-level security',
        ]);
      } finally {
        await client.end();
      }
    } finally {
      await asAdmin(async (c) => {
        await c.query(`revoke connect on database "${testDb.name}" from ${role}`);
        await c.query(`drop role ${role}`);
      });
    }
  });
});
