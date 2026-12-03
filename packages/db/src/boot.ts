// Boot-time database checks for the API and the worker (GUARDRAILS §2.6, ARCHITECTURE §13). RLS
// only protects tenants if the app connects as a role it applies to: never a superuser, a role with
// BYPASSRLS, or a role that owns the database, the schema or the tables (or can become one).
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;

/** Resolves when the database answers a trivial query. */
export async function pingDatabase(db: Queryable): Promise<void> {
  await db.query('select 1');
}

/**
 * Reasons the connected role could bypass row-level security. Empty means the role is safe to serve
 * requests with. Membership counts: a role that can `SET ROLE` to an owner is as good as the owner.
 */
export async function databaseRoleViolations(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{
    superuser: boolean;
    bypassrls: boolean;
    owns_database: boolean;
    owns_schema: boolean;
    owns_tables: boolean;
  }>(`
    select
      exists (select 1 from pg_roles r
              where r.rolsuper and pg_has_role(current_user, r.oid, 'MEMBER')) as superuser,
      exists (select 1 from pg_roles r
              where r.rolbypassrls and pg_has_role(current_user, r.oid, 'MEMBER')) as bypassrls,
      (select pg_has_role(current_user, d.datdba, 'MEMBER')
         from pg_database d where d.datname = current_database()) as owns_database,
      (select pg_has_role(current_user, n.nspowner, 'MEMBER')
         from pg_namespace n where n.nspname = 'public') as owns_schema,
      exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and pg_has_role(current_user, c.relowner, 'MEMBER'))
        as owns_tables
  `);
  const r = rows[0];
  if (!r) throw new Error('the database role check returned no row');
  const violations: string[] = [];
  if (r.superuser) violations.push('the database role is (or can become) a superuser');
  if (r.bypassrls) violations.push('the database role can bypass row-level security');
  if (r.owns_database) violations.push('the database role owns the database');
  if (r.owns_schema) violations.push('the database role owns the public schema');
  if (r.owns_tables) violations.push('the database role owns tables in the public schema');
  return violations;
}
