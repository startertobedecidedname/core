// `pnpm seed`: creates the local development database if it does not exist, applies the migrations,
// and writes the seed businesses (P0-21). Safe to run again: it only adds what is missing.
//
// Local development only. It needs a superuser connection (DATABASE_ADMIN_URL, default: the Compose
// database, whose cluster name is checked first), and refuses NODE_ENV=production. The database is
// PLATFORM_DEV_DATABASE (default platform_dev); the API then connects to it as app_user.
import { drizzle } from 'drizzle-orm/node-postgres';
import { createDatabase, ensureRoles, withAdmin } from '../admin.js';
import { runMigrations } from '../migrate.js';
import { closePool, createPool } from '../pool.js';
import { adminUrlFromEnv, assertDatabaseName, describeServer, roleUrl } from '../roles.js';
import { seedDatabase } from '../seed/seed.js';

const DEFAULT_DATABASE = 'platform_dev';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'pnpm seed refuses to run with NODE_ENV=production: seed data is for development',
    );
  }
  const database = assertDatabaseName(process.env.PLATFORM_DEV_DATABASE ?? DEFAULT_DATABASE);
  const adminUrl = adminUrlFromEnv();

  const created = await withAdmin(adminUrl, async (client) => {
    await ensureRoles(client);
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [
      database,
    ]);
    if (rowCount !== 0) return false;
    await createDatabase(client, database);
    return true;
  });
  await runMigrations(roleUrl(adminUrl, 'app_owner', database));

  const pool = createPool({ connectionString: roleUrl(adminUrl, 'app_user', database), max: 2 });
  try {
    const result = await seedDatabase(drizzle({ client: pool }));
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
    await closePool(pool);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
