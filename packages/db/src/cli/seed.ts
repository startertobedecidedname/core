// `pnpm seed`: creates the local development database if it does not exist, applies the migrations,
// and writes the seed businesses (P0-21). Safe to run again: it only adds what is missing.
//
// Local development only. It needs a superuser connection (DATABASE_ADMIN_URL, default: the Compose
// database, whose cluster name is checked first) and refuses:
// - NODE_ENV=production;
// - a server that is not on this machine (a loopback address or a Unix socket);
// - an existing database that `pnpm seed` did not create (it marks its own with a comment), so it
//   never migrates or writes into another database that app_owner happens to own.
// The database is PLATFORM_DEV_DATABASE (default platform_dev). Apps that use a database will
// connect to it as app_user; sign-in (packages/auth) as app_auth.
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { createDatabase, ensureRoles, withAdmin } from '../admin.js';
import { runMigrations } from '../migrate.js';
import { closePool, createPool } from '../pool.js';
import { adminUrlFromEnv, assertDatabaseName, describeServer, roleUrl } from '../roles.js';
import { seedDatabase } from '../seed/seed.js';

const DEFAULT_DATABASE = 'platform_dev';
/** The comment `pnpm seed` puts on a database it created. */
const SEED_DATABASE_MARKER = 'platform development database, created by pnpm seed';

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

/**
 * True if `url` connects to this machine: a loopback host, or a Unix socket folder. Judged on the
 * host pg will really use, which fills a missing one from PGHOST, as well as on the URL itself.
 */
function isLocalServer(url: string): boolean {
  const parsed = new URL(url);
  const resolved = new pg.Client({ connectionString: url }).host;
  const hosts = [parsed.hostname, ...parsed.searchParams.getAll('host'), resolved];
  return hosts.every((h) => h === '' || h.startsWith('/') || LOOPBACK.has(h.toLowerCase()));
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'pnpm seed refuses to run with NODE_ENV=production: seed data is for development',
    );
  }
  const database = assertDatabaseName(process.env.PLATFORM_DEV_DATABASE ?? DEFAULT_DATABASE);
  const adminUrl = adminUrlFromEnv();
  if (!isLocalServer(adminUrl)) {
    throw new Error(
      `pnpm seed runs against a database on this machine only, not ${describeServer(adminUrl)}`,
    );
  }

  const created = await withAdmin(adminUrl, async (client) => {
    await ensureRoles(client);
    const { rows } = await client.query<{ marker: string | null }>(
      `select shobj_description(oid, 'pg_database') as marker from pg_database where datname = $1`,
      [database],
    );
    if (rows.length > 0) {
      if (rows[0]?.marker !== SEED_DATABASE_MARKER) {
        throw new Error(
          `pnpm seed refuses database ${database}: it exists and pnpm seed did not create it`,
        );
      }
      return false;
    }
    await createDatabase(client, database);
    await client.query(
      `comment on database ${pg.escapeIdentifier(database)} is ${pg.escapeLiteral(SEED_DATABASE_MARKER)}`,
    );
    return true;
  });
  await runMigrations(roleUrl(adminUrl, 'app_owner', database));

  const pool = createPool({ connectionString: roleUrl(adminUrl, 'app_user', database), max: 2 });
  const authPool = createPool({
    connectionString: roleUrl(adminUrl, 'app_auth', database),
    max: 1,
  });
  try {
    const result = await seedDatabase(drizzle({ client: pool }), drizzle({ client: authPool }));
    const where = `${database} on ${describeServer(adminUrl)}`;
    console.log(`${created ? 'Created and seeded' : 'Seeded'} ${where}`);
    console.log(
      `  businesses: ${String(result.businesses.inserted)} added, ` +
        `${String(result.businesses.present)} already present`,
    );
    console.log(
      `  memberships: ${String(result.memberships.inserted)} added, ` +
        `${String(result.memberships.present)} already present`,
    );
  } finally {
    await Promise.all([closePool(pool), closePool(authPool)]);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
