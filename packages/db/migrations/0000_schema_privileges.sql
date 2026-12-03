-- Privileges (ARCHITECTURE §3). Runs as app_owner, which owns the database and so the public
-- schema. The roles themselves are created by packages/db/sql/roles.sql.
--
-- PUBLIC gets nothing by default. The application roles may connect and use the schema, and get
-- table and function privileges object by object in later migrations.
--
-- REVOKE by a role that does not own the object only warns, so first make sure that the
-- migrating role owns the database and the public schema; otherwise this file would change nothing.
DO $$
BEGIN
  IF (SELECT datdba FROM pg_database WHERE datname = current_database())
     <> current_user::regrole THEN
    RAISE EXCEPTION 'migrations must run as the database owner: % must own database %',
      current_user, current_database();
  END IF;
  IF (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'public')
     NOT IN (current_user::text, 'pg_database_owner') THEN
    RAISE EXCEPTION 'migrations must run as the schema owner: % must own schema public',
      current_user;
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_user, app_platform, app_marketplace;
--> statement-breakpoint
-- New functions are not executable by everyone. A SECURITY DEFINER helper must be granted to the
-- role that needs it, and should set its own search_path.
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
--> statement-breakpoint
-- Database-level: CONNECT for the app roles only, and no TEMPORARY (a temporary table can shadow a
-- table name inside a function that does not fix its search_path). The test harness applies the
-- same to every cloned database, because CREATE DATABASE does not copy database privileges.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO app_user, app_platform, app_marketplace',
    current_database()
  );
END
$$;
