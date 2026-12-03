// Tenant coverage of the migrated schema. The replay gate cannot see FORCE ROW LEVEL SECURITY,
// policy bodies or grants (docs/CI.md §3), so they are checked here, on the database built from the
// real migrations, against the registry in src/tenancy/registry.ts.
import { describe, expect, it } from 'vitest';
import { GLOBAL_TABLES, TENANT_TABLES } from '../src/tenancy/registry.js';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

/** The tenant predicate as Postgres prints it back (pg_get_expr) for `column`. */
const tenantPredicate = (column: string) =>
  `(${column} = (NULLIF(current_setting('app.business_id'::text, true), ''::text))::uuid)`;

const tenantTables = Object.entries(TENANT_TABLES);

async function publicTables(): Promise<string[]> {
  const { rows } = await testDb.pool('app_owner').query<{ name: string }>(`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1
  `);
  return rows.map((r) => r.name);
}

describe('tenant coverage', () => {
  it('registers every table in public exactly once, as tenant or global, with no stale entry', async () => {
    const tables = await publicTables();
    const tenant = Object.keys(TENANT_TABLES);
    const global = Object.keys(GLOBAL_TABLES);
    expect(
      tenant.filter((t) => global.includes(t)),
      'registered as both',
    ).toEqual([]);
    expect(
      tables.filter((t) => !tenant.includes(t) && !global.includes(t)),
      'not registered',
    ).toEqual([]);
    expect(
      [...tenant, ...global].filter((t) => !tables.includes(t)),
      'stale registry entries',
    ).toEqual([]);
    for (const [table, reason] of Object.entries(GLOBAL_TABLES)) {
      expect(reason.trim(), `${table}: a global table needs a reason`).not.toBe('');
    }
  });

  it.each(tenantTables)('%s: RLS is enabled and forced', async (table) => {
    const { rows } = await testDb.pool().query<{ enabled: boolean; forced: boolean }>(
      `select relrowsecurity as enabled, relforcerowsecurity as forced
       from pg_class where oid = $1::regclass`,
      [`public.${table}`],
    );
    expect(rows).toEqual([{ enabled: true, forced: true }]);
  });

  it.each(tenantTables)(
    '%s: has only the tenant policy, for all commands and roles, on %s',
    async (table, column) => {
      const { rows } = await testDb.pool().query(
        `select polname as name, polpermissive as permissive, polcmd as cmd,
                array(select coalesce(r.rolname::text, 'public') from unnest(p.polroles) as u(oid)
                      left join pg_roles r on r.oid = u.oid) as roles,
                pg_get_expr(polqual, polrelid) as using, pg_get_expr(polwithcheck, polrelid) as check
         from pg_policy p where polrelid = $1::regclass`,
        [`public.${table}`],
      );
      expect(rows).toEqual([
        {
          name: 'tenant_isolation',
          permissive: true,
          cmd: '*',
          roles: ['public'],
          using: tenantPredicate(column),
          check: tenantPredicate(column),
        },
      ]);
    },
  );

  it.each(tenantTables)('%s: %s is a non-null uuid', async (table, column) => {
    const { rows } = await testDb.pool().query(
      `select data_type as type, is_nullable as nullable from information_schema.columns
       where table_schema = 'public' and table_name = $1 and column_name = $2`,
      [table, column],
    );
    expect(rows).toEqual([{ type: 'uuid', nullable: 'NO' }]);
  });

  it.each(tenantTables)('%s: has an index whose first column is %s', async (table, column) => {
    const { rows } = await testDb.pool().query<{ first: string }>(
      `select a.attname as first from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
       where i.indrelid = $1::regclass`,
      [`public.${table}`],
    );
    expect(rows.map((r) => r.first)).toContain(column);
  });

  it.each(tenantTables)(
    '%s: app_user holds no TRUNCATE, REFERENCES or TRIGGER (TRUNCATE ignores RLS)',
    async (table) => {
      const { rows } = await testDb.pool().query<{ privilege: string }>(
        `select p as privilege from unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
         where has_table_privilege('app_user', $1, p)`,
        [`public.${table}`],
      );
      expect(rows).toEqual([]);
    },
  );

  it.each(tenantTables)(
    '%s: app_platform and app_marketplace hold no privilege (they get explicit policies later)',
    async (table) => {
      const { rows } = await testDb.pool().query<{ role: string; privilege: string }>(
        `select r as role, p as privilege
         from unnest(array['app_platform', 'app_marketplace']) as r,
              unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                           'TRIGGER']) as p
         where has_table_privilege(r, $1, p)`,
        [`public.${table}`],
      );
      expect(rows).toEqual([]);
    },
  );
});
