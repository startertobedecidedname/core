import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

describe('test database harness', () => {
  it('connects tests as app_user, which is not a superuser and cannot bypass RLS', async () => {
    const result = await testDb.db.execute<{
      user: string;
      superuser: boolean;
      bypassrls: boolean;
    }>(sql`
      select current_user as "user", r.rolsuper as superuser, r.rolbypassrls as bypassrls
      from pg_roles r where r.rolname = current_user
    `);
    expect(result.rows).toEqual([{ user: 'app_user', superuser: false, bypassrls: false }]);
  });

  it('gives each test file its own database cloned from the migrated template', async () => {
    const { rows } = await testDb.pool().query<{ db: string; owner: string }>(`
      select current_database() as db, pg_get_userbyid(d.datdba) as owner
      from pg_database d where d.datname = current_database()
    `);
    expect(rows[0]?.db).toBe(testDb.name);
    expect(rows[0]?.owner).toBe('app_owner');

    // The migrations ran: the migrator's journal is present and complete.
    const owner = testDb.pool('app_owner');
    const applied = await owner.query<{ n: string }>(
      'select count(*)::text as n from drizzle.__drizzle_migrations',
    );
    expect(Number(applied.rows[0]?.n)).toBeGreaterThan(0);
  });

  it('does not let app_user create tables or own the schema', async () => {
    await expect(testDb.pool().query('create table should_fail (id int)')).rejects.toThrow(
      /permission denied/,
    );
  });

  // Review findings on P0-03: PUBLIC must not hand the app roles anything by default.
  it('gives PUBLIC no privileges on the public schema; the app roles have USAGE only', async () => {
    const { rows } = await testDb.pool().query<{ publicGrants: string }>(`
      select count(*)::text as "publicGrants"
      from pg_namespace n, aclexplode(n.nspacl) a
      where n.nspname = 'public' and a.grantee = 0
    `);
    expect(rows[0]?.publicGrants).toBe('0');
    for (const role of ['app_user', 'app_platform', 'app_marketplace', 'app_auth']) {
      const r = await testDb.pool().query<{ usage: boolean; create: boolean }>(
        `select has_schema_privilege($1, 'public', 'USAGE') as usage,
                has_schema_privilege($1, 'public', 'CREATE') as create`,
        [role],
      );
      expect(r.rows[0], role).toEqual({ usage: true, create: false });
    }
  });

  it('does not let the app roles execute a new function unless it is granted', async () => {
    const owner = testDb.pool('app_owner');
    await owner.query(
      `create function harness_definer() returns integer
       language sql security definer set search_path = pg_catalog as 'select 1'`,
    );
    const { rows } = await owner.query<{ role: string; can: boolean }>(`
      select r as role, has_function_privilege(r, 'harness_definer()', 'EXECUTE') as can
      from unnest(array['app_user', 'app_platform', 'app_marketplace', 'app_auth']) as r
    `);
    expect(rows).toEqual([
      { role: 'app_user', can: false },
      { role: 'app_platform', can: false },
      { role: 'app_marketplace', can: false },
      { role: 'app_auth', can: false },
    ]);
    await expect(testDb.pool().query('select harness_definer()')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('lets the app roles connect to the database but not create temporary tables', async () => {
    const { rows } = await testDb.pool().query<{ role: string; connect: boolean; temp: boolean }>(`
      select r as role,
             has_database_privilege(r, current_database(), 'CONNECT') as connect,
             has_database_privilege(r, current_database(), 'TEMP') as temp
      from unnest(array['app_user', 'app_platform', 'app_marketplace', 'app_auth']) as r
    `);
    expect(rows).toEqual([
      { role: 'app_user', connect: true, temp: false },
      { role: 'app_platform', connect: true, temp: false },
      { role: 'app_marketplace', connect: true, temp: false },
      { role: 'app_auth', connect: true, temp: false },
    ]);
    await expect(testDb.pool().query('create temporary table t (id int)')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('keeps the app roles out of every other role, so none can SET ROLE to the owner', async () => {
    const { rows } = await testDb.pool().query<{ member: string; of: string }>(`
      select m.rolname as member, g.rolname as of
      from pg_auth_members am
      join pg_roles m on m.oid = am.member
      join pg_roles g on g.oid = am.roleid
      where m.rolname in ('app_owner', 'app_user', 'app_platform', 'app_marketplace', 'app_auth')
    `);
    expect(rows).toEqual([]);
  });

  it.each(['app_platform', 'app_marketplace', 'app_auth'] as const)(
    'provides the %s role without superuser or BYPASSRLS',
    async (role) => {
      const { rows } = await testDb
        .pool(role)
        .query<{ user: string; superuser: boolean; bypassrls: boolean }>(
          `select current_user as "user", rolsuper as superuser, rolbypassrls as bypassrls
           from pg_roles where rolname = current_user`,
        );
      expect(rows).toEqual([{ user: role, superuser: false, bypassrls: false }]);
    },
  );
});
