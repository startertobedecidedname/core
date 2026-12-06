-- Database roles (ARCHITECTURE §3). Cluster-wide, so they are created by a superuser before any
-- migration runs: by the local Docker Compose init, by the test harness, and by infrastructure in
-- deployed environments (P0-19), which also sets their passwords. Safe to run more than once.
--
--   app_owner        owns the schema; migrations run as this role.
--   app_user         the API's role. Does not own tables, cannot bypass RLS.
--   app_platform     platform-wide jobs (billing close and similar), through explicit policies.
--   app_marketplace  reads only the public listings projection.
--   app_auth         sign-in (packages/auth): the only role with grants on the identity tables.
--
-- None is a superuser, none can bypass RLS, create roles or create databases. Table privileges are
-- granted table by table in the migrations, never by default.
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['app_owner', 'app_user', 'app_platform', 'app_marketplace', 'app_auth'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I LOGIN', r);
    END IF;
    EXECUTE format(
      'ALTER ROLE %I LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION',
      r
    );
    -- The application roles resolve names in public only, whatever the database's setting (which
    -- its owner, app_owner, may change) or a schema named after the role: a role's own setting
    -- wins over the database's, and only a superuser or CREATEROLE may change it.
    IF r <> 'app_owner' THEN
      EXECUTE format('ALTER ROLE %I SET search_path = public', r);
    END IF;
  END LOOP;
END
$$;
