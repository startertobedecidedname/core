// Tenant coverage of the migrated schema. The replay gate cannot see FORCE ROW LEVEL SECURITY,
// policy bodies or grants (docs/CI.md §3), so they are checked here, on the database built from the
// real migrations, against the registry in src/tenancy/registry.ts.
//
// Each check is a query that returns its problems. The checks run on the real schema (each must
// find nothing), and each is also run on a planted violation inside a rolled-back transaction (each
// must find it), so no check can pass vacuously.
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import {
  GLOBAL_TABLES,
  TENANT_GRANT_EXCEPTIONS,
  TENANT_POLICY_EXCEPTIONS,
  TENANT_TABLES,
} from '../src/tenancy/registry.js';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

type Registry = Readonly<Record<string, string>>;
interface Registries {
  tenant: Registry;
  global: Registry;
}
const REAL: Registries = { tenant: TENANT_TABLES, global: GLOBAL_TABLES };

type Queryable = Pick<pg.PoolClient, 'query'>;
type Check = (q: Queryable, r: Registries) => Promise<string[]>;

/** The tenant predicate as Postgres prints it back (pg_get_expr) for `column`. */
const tenantPredicate = (column: string) =>
  `(${column} = (NULLIF(current_setting('app.business_id'::text, true), ''::text))::uuid)`;

async function rows<R extends pg.QueryResultRow>(
  q: Queryable,
  text: string,
  params: unknown[] = [],
) {
  return (await q.query<R>(text, params)).rows;
}

/** Every relation in public (tables, partitioned tables, views, materialised and foreign tables). */
const registration: Check = async (q, r) => {
  const relations = (
    await rows<{ name: string }>(
      q,
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')`,
    )
  ).map((x) => x.name);
  const tenant = Object.keys(r.tenant);
  const global = Object.keys(r.global);
  return [
    ...tenant.filter((t) => global.includes(t)).map((t) => `${t}: registered as both`),
    ...relations
      .filter((t) => !tenant.includes(t) && !global.includes(t))
      .map((t) => `${t}: not registered`),
    ...[...tenant, ...global]
      .filter((t) => !relations.includes(t))
      .map((t) => `${t}: stale registry entry`),
    ...Object.entries(r.global)
      .filter(([, reason]) => reason.trim() === '')
      .map(([t]) => `${t}: global without a reason`),
  ];
};

/** A relation with a business_id column is business-owned: it must be a tenant table keyed on it. */
const businessIdColumns: Check = async (q, r) =>
  (
    await rows<{ name: string }>(
      q,
      `select c.relname as name from pg_attribute a
       join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and a.attname = 'business_id' and not a.attisdropped
         and c.relkind in ('r', 'p', 'v', 'm', 'f')`,
    )
  )
    .filter((x) => r.tenant[x.name] !== 'business_id')
    .map((x) => `${x.name}: has business_id but is not a tenant table keyed on it`);

const perTenantTable =
  (check: (q: Queryable, table: string, column: string) => Promise<string[]>): Check =>
  async (q, r) =>
    (await Promise.all(Object.entries(r.tenant).map(([t, c]) => check(q, t, c)))).flat();

const rlsForced = perTenantTable(async (q, table) => {
  const [rel] = await rows<{ enabled: boolean; forced: boolean }>(
    q,
    `select relrowsecurity as enabled, relforcerowsecurity as forced
     from pg_class where oid = $1::regclass`,
    [`public.${table}`],
  );
  return rel?.enabled === true && rel.forced ? [] : [`${table}: RLS not enabled and forced`];
});

const onlyTenantPolicy = perTenantTable(async (q, table, column) => {
  const policies = await rows<{ name: string }>(
    q,
    `select polname as name, polpermissive as permissive, polcmd as cmd,
            array(select coalesce(r.rolname::text, 'public') from unnest(p.polroles) as u(oid)
                  left join pg_roles r on r.oid = u.oid) as roles,
            pg_get_expr(polqual, polrelid) as using, pg_get_expr(polwithcheck, polrelid) as check
     from pg_policy p where polrelid = $1::regclass`,
    [`public.${table}`],
  );
  const expected = [
    {
      name: 'tenant_isolation',
      permissive: true,
      cmd: '*',
      roles: ['public'],
      using: tenantPredicate(column),
      check: tenantPredicate(column),
    },
    // The named exceptions (registry.ts), each exact. Every one must carry a reason.
    ...(TENANT_POLICY_EXCEPTIONS[table] ?? []).map((e) => ({
      name: e.reason.trim() === '' ? '(no reason)' : e.name,
      permissive: true,
      cmd: e.cmd,
      roles: e.roles,
      using: e.using,
      check: e.check,
    })),
  ];
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return JSON.stringify([...policies].sort(byName)) === JSON.stringify(expected.sort(byName))
    ? []
    : [`${table}: policies differ from the tenant template: ${JSON.stringify(policies)}`];
});

const tenantColumnUuid = perTenantTable(async (q, table, column) => {
  // pg_attribute, not information_schema: the latter hides tables the role holds no grant on
  // (audit_chain_heads, which only the audit trigger writes).
  const cols = await rows<{ type: string; nullable: string }>(
    q,
    `select format_type(a.atttypid, a.atttypmod) as type,
            case when a.attnotnull then 'NO' else 'YES' end as nullable
     from pg_attribute a
     where a.attrelid = $1::regclass and a.attname = $2 and a.attnum > 0 and not a.attisdropped`,
    [`public.${table}`, column],
  );
  return cols.length === 1 && cols[0]?.type === 'uuid' && cols[0].nullable === 'NO'
    ? []
    : [`${table}.${column}: not a non-null uuid`];
});

const tenantIndex = perTenantTable(async (q, table, column) => {
  const firsts = await rows<{ first: string }>(
    q,
    `select a.attname as first from pg_index i
     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where i.indrelid = $1::regclass`,
    [`public.${table}`],
  );
  return firsts.some((f) => f.first === column)
    ? []
    : [`${table}: no index starting with ${column}`];
});

const appUserNoBypassPrivileges = perTenantTable(async (q, table) =>
  (
    await rows<{ privilege: string }>(
      q,
      `select p as privilege from unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) as p
       where has_table_privilege('app_user', $1, p)`,
      [`public.${table}`],
    )
  ).map((x) => `${table}: app_user holds ${x.privilege}`),
);

/** Table and column privileges both: a column grant is invisible to has_table_privilege. */
const otherRolesNoPrivileges = perTenantTable(async (q, table) =>
  (
    await rows<{ role: string; privilege: string }>(
      q,
      `select r as role, p as privilege
       from unnest(array['app_platform', 'app_marketplace', 'app_auth']) as r,
            unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                         'TRIGGER']) as p
       where has_table_privilege(r, $1, p)
          or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
              and has_any_column_privilege(r, $1, p))`,
      [`public.${table}`],
    )
  )
    // The named exceptions (registry.ts), each with a reason.
    .filter(
      (x) =>
        !(TENANT_GRANT_EXCEPTIONS[table] ?? []).some(
          (e) =>
            e.role === x.role &&
            e.reason.trim() !== '' &&
            (e.privileges as readonly string[]).includes(x.privilege),
        ),
    )
    .map((x) => `${table}: ${x.role} holds ${x.privilege}`),
);

/** A database- or role-level default for the setting would come back after every transaction. */
const noStoredTenantSetting: Check = async (q) =>
  (
    await rows<{ setting: string }>(
      q,
      `select s as setting from pg_db_role_setting, unnest(setconfig) as s
       where (s like 'app.business_id=%' or s like 'app.outbox_scan=%')
         and setdatabase in (0, (select oid from pg_database where datname = current_database()))
       order by s`,
    )
  ).map((x) => `a stored default sets ${x.setting.split('=')[0] ?? ''}`);

const CHECKS: Record<string, Check> = {
  'every relation in public is registered once, with no stale entry': registration,
  'every relation with business_id is a tenant table keyed on it': businessIdColumns,
  'RLS is enabled and forced on every tenant table': rlsForced,
  'every tenant table has only the tenant policy': onlyTenantPolicy,
  'every tenant column is a non-null uuid': tenantColumnUuid,
  'every tenant table has an index starting with its tenant column': tenantIndex,
  'app_user holds no TRUNCATE, REFERENCES or TRIGGER on a tenant table': appUserNoBypassPrivileges,
  'app_platform and app_marketplace hold no table or column privilege on a tenant table':
    otherRolesNoPrivileges,
  'no database or role default sets the tenant setting': noStoredTenantSetting,
};

/** Runs `plant` and then `check` as app_owner in one transaction, and rolls everything back. */
async function planted(
  plant: string[],
  check: Check,
  registries: Registries = REAL,
): Promise<string[]> {
  const client = await testDb.pool('app_owner').connect();
  try {
    await client.query('begin');
    for (const statement of plant) await client.query(statement);
    return await check(client, registries);
  } finally {
    await client.query('rollback');
    client.release();
  }
}

describe('tenant coverage of the migrated schema', () => {
  it('registers at least the tenancy tables (so the per-table checks are not vacuous)', () => {
    expect(Object.keys(TENANT_TABLES)).toEqual(
      expect.arrayContaining(['businesses', 'memberships']),
    );
  });

  it.each(Object.entries(CHECKS))('%s', async (_name, check) => {
    expect(await check(testDb.pool(), REAL)).toEqual([]);
  });
});

describe('each coverage check finds a planted violation', () => {
  it('an unregistered table', async () => {
    expect(await planted(['create table planted_t (id int)'], registration)).toEqual([
      'planted_t: not registered',
    ]);
  });

  it('an unregistered view', async () => {
    expect(await planted(['create view planted_v as select 1 as x'], registration)).toEqual([
      'planted_v: not registered',
    ]);
  });

  it('a stale registry entry, and a global table without a reason', async () => {
    const problems = await registration(testDb.pool(), {
      tenant: TENANT_TABLES,
      global: { ...GLOBAL_TABLES, gone: ' ' },
    });
    expect(problems).toEqual(['gone: stale registry entry', 'gone: global without a reason']);
  });

  it('a global table that has a business_id column', async () => {
    const problems = await planted(
      ['create table planted_g (business_id uuid)'],
      businessIdColumns,
      { tenant: TENANT_TABLES, global: { planted_g: 'planted' } },
    );
    expect(problems).toEqual(['planted_g: has business_id but is not a tenant table keyed on it']);
  });

  it('a named policy exception that was widened', async () => {
    const problems = await planted(
      ['alter policy job_outbox_relay_scan on job_outbox using (true)'],
      onlyTenantPolicy,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^job_outbox: policies differ/);
  });

  it('every named policy exception is on a tenant table and has a reason', () => {
    for (const [table, exceptions] of Object.entries(TENANT_POLICY_EXCEPTIONS)) {
      expect(TENANT_TABLES[table], table).toBeDefined();
      for (const e of exceptions) expect(e.reason.trim(), e.name).not.toBe('');
    }
    for (const [table, exceptions] of Object.entries(TENANT_GRANT_EXCEPTIONS)) {
      expect(TENANT_TABLES[table], table).toBeDefined();
      for (const e of exceptions) expect(e.reason.trim(), e.role).not.toBe('');
    }
  });

  it('a grant to app_platform beyond its named exception', async () => {
    expect(
      await planted(['grant delete on job_outbox to app_platform'], otherRolesNoPrivileges),
    ).toEqual(['job_outbox: app_platform holds DELETE']);
  });

  it('RLS not forced', async () => {
    expect(
      await planted(['alter table memberships no force row level security'], rlsForced),
    ).toEqual(['memberships: RLS not enabled and forced']);
  });

  it('an extra permissive policy', async () => {
    const problems = await planted(
      ['create policy planted_open on memberships for select using (true)'],
      onlyTenantPolicy,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^memberships: policies differ/);
  });

  it('a nullable tenant column', async () => {
    expect(
      await planted(
        ['alter table memberships alter column business_id drop not null'],
        tenantColumnUuid,
      ),
    ).toEqual(['memberships.business_id: not a non-null uuid']);
  });

  it('no index starting with the tenant column', async () => {
    expect(
      await planted(
        ['alter table memberships drop constraint memberships_business_user_key'],
        tenantIndex,
      ),
    ).toEqual(['memberships: no index starting with business_id']);
  });

  it('TRUNCATE granted to app_user', async () => {
    expect(
      await planted(['grant truncate on memberships to app_user'], appUserNoBypassPrivileges),
    ).toEqual(['memberships: app_user holds TRUNCATE']);
  });

  it('a column-level grant to app_marketplace', async () => {
    expect(
      await planted(
        ['grant select (id, name) on businesses to app_marketplace'],
        otherRolesNoPrivileges,
      ),
    ).toEqual(['businesses: app_marketplace holds SELECT']);
  });

  it('a database default for the tenant setting (only a superuser can store one)', async () => {
    const value = `'00000000-0000-0000-0000-000000000000'`;
    // The owner cannot: Postgres refuses to store a custom setting for a non-superuser.
    await expect(
      planted(
        [`alter database ${testDb.name} set app.business_id = ${value}`],
        noStoredTenantSetting,
      ),
    ).rejects.toThrow(/permission denied to set parameter/);
    // A superuser can (as infrastructure could by mistake); the check must catch it.
    const url = new URL(inject('platformDb').adminUrl);
    url.pathname = `/${testDb.name}`;
    const admin = new pg.Client({ connectionString: url.toString() });
    await admin.connect();
    try {
      await admin.query('begin');
      await admin.query(`alter database ${testDb.name} set app.business_id = ${value}`);
      await admin.query(`alter role app_platform set app.outbox_scan = 'on'`);
      expect(await noStoredTenantSetting(admin, REAL)).toEqual([
        'a stored default sets app.business_id',
        'a stored default sets app.outbox_scan',
      ]);
    } finally {
      await admin.query('rollback');
      await admin.end();
    }
  });
});
