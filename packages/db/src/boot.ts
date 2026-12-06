// Boot-time database checks for the API and the worker (GUARDRAILS §2.6, ARCHITECTURE §13). RLS
// only protects tenants if the app connects as a role it applies to: never a superuser, a role with
// BYPASSRLS, or a role that owns the database, a schema or a table (or can become one). The checks
// are made for the login role too: a superuser login that switched to a safe role (`SET ROLE`, an
// `options=-c role=...` connection parameter, a role default) can switch back at any time.
import type pg from 'pg';

type Queryable = Pick<pg.Pool, 'query'>;

// A schema that is not one of Postgres's own (pg_catalog, information_schema, pg_toast, and the
// per-session temporary schemas). Applied to pg_namespace aliased `n`.
const USER_SCHEMA = `n.nspname <> 'information_schema' and n.nspname !~ '^pg_'`;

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
    owns_public: boolean;
    owns_other_schema: boolean;
    owns_tables: boolean;
    server_files: boolean;
    replication: boolean;
    owns_functions: boolean;
    owns_types: boolean;
    all_data: boolean;
    switched_role: boolean;
    member_of_auth: boolean;
  }>(`
    select
      exists (select 1 from pg_roles r
              where r.rolsuper and pg_has_role(current_user, r.oid, 'MEMBER')) as superuser,
      exists (select 1 from pg_roles r
              where r.rolbypassrls and pg_has_role(current_user, r.oid, 'MEMBER')) as bypassrls,
      (select pg_has_role(current_user, d.datdba, 'MEMBER')
         from pg_database d where d.datname = current_database()) as owns_database,
      exists (select 1 from pg_namespace n
              where n.nspname = 'public' and pg_has_role(current_user, n.nspowner, 'MEMBER'))
        as owns_public,
      exists (select 1 from pg_namespace n
              where n.nspname <> 'public' and ${USER_SCHEMA}
                and pg_has_role(current_user, n.nspowner, 'MEMBER')) as owns_other_schema,
      exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where ${USER_SCHEMA}
                and pg_has_role(current_user, c.relowner, 'MEMBER')) as owns_tables,
      (pg_has_role(current_user, 'pg_execute_server_program', 'MEMBER')
        or pg_has_role(current_user, 'pg_read_server_files', 'MEMBER')
        or pg_has_role(current_user, 'pg_write_server_files', 'MEMBER')) as server_files,
      exists (select 1 from pg_roles r
              where r.rolreplication and pg_has_role(current_user, r.oid, 'MEMBER'))
        as replication,
      exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where ${USER_SCHEMA} and pg_has_role(current_user, p.proowner, 'MEMBER'))
        as owns_functions,
      exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
              where ${USER_SCHEMA} and pg_has_role(current_user, t.typowner, 'MEMBER'))
        as owns_types,
      exists (select 1 from pg_roles r
              where r.rolname in ('pg_read_all_data', 'pg_write_all_data')
                and pg_has_role(current_user, r.oid, 'MEMBER')) as all_data,
      session_user <> current_user as switched_role,
      (current_user <> 'app_auth'
        and exists (select 1 from pg_roles r
                    where r.rolname = 'app_auth' and pg_has_role(current_user, r.oid, 'MEMBER')))
        as member_of_auth
  `);
  const r = rows[0];
  if (!r) throw new Error('the database role check returned no row');
  const violations: string[] = [];
  if (r.superuser) violations.push('the database role is (or can become) a superuser');
  if (r.bypassrls) violations.push('the database role can bypass row-level security');
  if (r.owns_database) violations.push('the database role owns the database');
  if (r.owns_public) violations.push('the database role owns the public schema');
  if (r.owns_other_schema) {
    violations.push('the database role owns a schema other than the system ones');
  }
  if (r.owns_tables) violations.push('the database role owns tables (or other relations)');
  // Dropping an owned function with CASCADE drops the triggers that use it (append-only guards).
  if (r.owns_functions) violations.push('the database role owns functions');
  // An owned type (an enum such as business_role) can be altered or dropped with what uses it.
  if (r.owns_types) violations.push('the database role owns types');
  // pg_write_all_data grants UPDATE and DELETE everywhere, undoing the append-only grants.
  if (r.all_data) violations.push('the database role can read or write all data');
  if (r.switched_role) {
    violations.push('the connection switched role after login: connect as the app role itself');
  }
  if (r.server_files) violations.push('the database role can reach server files or programs');
  if (r.replication) violations.push('the database role can replicate the database');
  // Only sign-in connects as the sign-in role; a business role that could SET ROLE to it could
  // read every account (ARCHITECTURE §3).
  if (r.member_of_auth) violations.push('the database role is a member of the sign-in role');
  return violations;
}
