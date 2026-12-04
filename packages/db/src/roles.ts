/** Database roles (ARCHITECTURE §3). Created by sql/roles.sql. */
export const DB_ROLES = [
  'app_owner',
  'app_user',
  'app_platform',
  'app_marketplace',
  'app_auth',
] as const;
export type DbRole = (typeof DB_ROLES)[number];

/** `cluster_name` of the Docker Compose database (docker-compose.yml). */
export const LOCAL_CLUSTER_NAME = 'platform-local';

/**
 * Local default: the Docker Compose database (pnpm db:up), on PLATFORM_DB_PORT like Compose.
 * Override with DATABASE_ADMIN_URL.
 */
export function defaultAdminUrl(): string {
  const port = process.env.PLATFORM_DB_PORT ?? '5433';
  if (!/^\d+$/.test(port)) throw new Error(`PLATFORM_DB_PORT must be a port number, got "${port}"`);
  return `postgres://postgres@127.0.0.1:${port}/postgres`;
}

export function adminUrlFromEnv(): string {
  return process.env.DATABASE_ADMIN_URL ?? defaultAdminUrl();
}

/** Throws unless the server on the default local URL is the platform's Compose database. */
export function assertLocalCluster(clusterName: string, server: string): void {
  if (clusterName !== LOCAL_CLUSTER_NAME) {
    throw new Error(
      `The Postgres at ${server} is not the platform's local database (cluster_name ` +
        `"${clusterName}", expected "${LOCAL_CLUSTER_NAME}"). Refusing superuser work there. ` +
        'Run `pnpm db:up` (set PLATFORM_DB_PORT if the port is taken), or set DATABASE_ADMIN_URL.',
    );
  }
}

const DATABASE_NAME = /^[a-z0-9_]+$/;

export function assertDatabaseName(name: string): string {
  if (!DATABASE_NAME.test(name)) {
    throw new Error(`database name must match [a-z0-9_]+, got "${name}"`);
  }
  return name;
}

/**
 * Builds the URL for `role` on `database` from the admin URL: same host, port and options, no
 * password. Local and CI Postgres use trust auth for these roles; deployed environments get their
 * own connection settings (P0-19).
 */
export function roleUrl(baseUrl: string, role: DbRole, database: string): string {
  const url = new URL(baseUrl);
  url.username = role;
  url.password = '';
  url.pathname = `/${assertDatabaseName(database)}`;
  return url.toString();
}

/** host:port of a connection URL, for error messages that must not print credentials. */
export function describeServer(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.hostname}:${url.port || '5432'}`;
}
