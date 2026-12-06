// Privileges on the pg-boss schema and the jobs tables (migration 0005), measured on the migrated
// database: app_user and app_marketplace reach nothing in pgboss; app_platform runs pg-boss but can
// create, alter or drop nothing, and cannot store a table name pg-boss would splice into SQL.
import { useTestDatabase } from '@platform/db/testing';
import { describe, expect, it } from 'vitest';

const testDb = useTestDatabase();

async function denied(role: 'app_user' | 'app_platform' | 'app_marketplace', statement: string) {
  try {
    await testDb.pool(role).query(statement);
    return 'allowed';
  } catch (error) {
    return (error as Error).message;
  }
}

describe('pgboss schema privileges', () => {
  it('app_user, app_marketplace and PUBLIC hold nothing in pgboss', async () => {
    const { rows } = await testDb.pool('app_owner').query<{ what: string }>(
      `select r || ' ' || p || ' ' || o as what
       from unnest(array['app_user', 'app_marketplace', 'public']) as r,
            lateral (
              select 'schema' as p, 'pgboss' as o
                where has_schema_privilege(r, 'pgboss', 'USAGE')
                   or has_schema_privilege(r, 'pgboss', 'CREATE')
              union all
              select priv, c.relname from pg_class c, unnest(array['SELECT', 'INSERT', 'UPDATE',
                     'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as priv
                where c.relnamespace = 'pgboss'::regnamespace and c.relkind in ('r', 'p', 'v')
                  and (has_table_privilege(r, c.oid, priv)
                       or (priv in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                           and has_any_column_privilege(r, c.oid, priv)))
              union all
              select 'EXECUTE', p.proname from pg_proc p
                where p.pronamespace = 'pgboss'::regnamespace
                  and has_function_privilege(r, p.oid, 'EXECUTE')
            ) as x`,
    );
    expect(rows.map((r) => r.what)).toEqual([]);
  });

  it('app_user cannot reach a pgboss table or function', async () => {
    for (const statement of [
      'select 1 from pgboss.job limit 1',
      `insert into pgboss.job_common (name, data) values ('platform.heartbeat', '{}')`,
      'select pgboss.job_now()',
    ]) {
      expect(await denied('app_user', statement), statement).toMatch(/permission denied/);
    }
  });

  it('app_platform owns nothing in pgboss and can create or drop nothing there', async () => {
    expect(await denied('app_platform', 'create table pgboss.planted (x int)')).toMatch(
      /permission denied/,
    );
    expect(await denied('app_platform', 'drop table pgboss.job_common')).toMatch(/must be owner/);
    expect(
      await denied(
        'app_platform',
        `select pgboss.job_table_run('DROP TABLE pgboss.job', 'job_common')`,
      ),
    ).toMatch(/must be owner/);
    const { rows } = await testDb.pool('app_owner').query<{ n: number }>(
      `select count(*)::int as n from pg_class c join pg_roles r on r.oid = c.relowner
         where c.relnamespace = 'pgboss'::regnamespace and r.rolname <> 'app_owner'`,
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('app_platform cannot add or remove a background command, or change one but its status', async () => {
    // pg-boss runs pgboss.bam's command text as whichever role processes it: app_platform must not
    // be able to plant one for a more privileged role to run.
    expect(
      await denied(
        'app_platform',
        `insert into pgboss.bam (name, version, table_name, command) values ('x', 1, 'job_common', 'select 1')`,
      ),
    ).toMatch(/permission denied/);
    expect(await denied('app_platform', 'delete from pgboss.bam')).toMatch(/permission denied/);
    const { rows } = await testDb.pool('app_owner').query<{ column: string }>(
      `select a.attname as column from pg_attribute a
       where a.attrelid = 'pgboss.bam'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('app_platform', a.attrelid, a.attnum, 'UPDATE')
       order by a.attname`,
    );
    expect(rows.map((r) => r.column)).toEqual(['completed_on', 'error', 'started_on', 'status']);
  });

  it('app_platform cannot add or remove the schema version row', async () => {
    expect(await denied('app_platform', 'delete from pgboss.version')).toMatch(/permission denied/);
    expect(await denied('app_platform', `insert into pgboss.version (version) values (1)`)).toMatch(
      /permission denied/,
    );
  });

  it('a queue cannot carry a table name pg-boss would splice into SQL, or be partitioned', async () => {
    const insert = (tableName: string, partition: boolean) =>
      denied(
        'app_platform',
        `insert into pgboss.queue (name, policy, retry_limit, retry_delay, retry_backoff,
           expire_seconds, retention_seconds, deletion_seconds, partition, table_name)
         values ('zz.planted', 'standard', 0, 0, false, 60, 60, 60, ${String(partition)},
                 '${tableName.replaceAll("'", "''")}')`,
      );
    expect(await insert('x; GRANT SELECT ON public.businesses TO app_platform; --', true)).toMatch(
      /queue_table_name_safe/,
    );
    expect(await insert('j0123', true)).toMatch(/queue_table_name_safe/);
    expect(await insert('job_common', true)).toMatch(/queue_table_name_safe/);
  });
});

describe('jobs tables', () => {
  it('app_marketplace holds nothing on job_outbox or worker_heartbeats', async () => {
    for (const statement of [
      'select 1 from job_outbox limit 1',
      'select 1 from worker_heartbeats limit 1',
    ]) {
      expect(await denied('app_marketplace', statement), statement).toMatch(/permission denied/);
    }
  });

  it('app_user may insert only the four outbox columns', async () => {
    const { rows } = await testDb.pool('app_owner').query<{ column: string }>(
      `select a.attname as column from pg_attribute a
       where a.attrelid = 'public.job_outbox'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('app_user', a.attrelid, a.attnum, 'INSERT')
       order by a.attname`,
    );
    expect(rows.map((r) => r.column)).toEqual(['business_id', 'key', 'payload', 'queue']);
  });

  it('app_platform may update only relayed_at and next_attempt_at, and may not insert or delete outbox rows', async () => {
    const { rows } = await testDb.pool('app_owner').query<{ column: string }>(
      `select a.attname as column from pg_attribute a
       where a.attrelid = 'public.job_outbox'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('app_platform', a.attrelid, a.attnum, 'UPDATE')
       order by a.attname`,
    );
    expect(rows.map((r) => r.column)).toEqual(['next_attempt_at', 'relayed_at']);
    const { rows: table } = await testDb.pool('app_owner').query<{ ins: boolean; del: boolean }>(
      `select has_table_privilege('app_platform', 'public.job_outbox', 'INSERT') as ins,
              has_table_privilege('app_platform', 'public.job_outbox', 'DELETE') as del`,
    );
    expect(table).toEqual([{ ins: false, del: false }]);
  });
});
