// Per-test-file database (QUALITY §1 rule 4). Call useTestDatabase() once at the top of a
// *.db.test.ts file. Before the file's tests run, it clones the migrated template into a database
// of the file's own; afterwards it closes the connections and drops that database.
//
// Tests connect as app_user (no superuser, no BYPASSRLS, owns nothing) through `db` or `pool()`.
// Other roles are available through pool(role) for fixtures that app_user may not create, and
// `authDb` is the app_auth role, the only one that may write accounts (createTestUser).
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { afterAll, beforeAll, inject } from 'vitest';
import { createDatabase, dropDatabase, randomId, withAdmin } from '../admin.js';
import { closePool, createPool } from '../pool.js';
import { roleUrl, type DbRole } from '../roles.js';
// The `platformDb` value that inject() reads is declared there; consumers in other packages need it.
import type {} from './global-setup.js';

export { createTestBusiness, createTestUser } from './fixtures.js';
export {
  assertMatrixCovers,
  checkCrossReach,
  checkOwnReach,
  describeIsolation,
  isolationCase,
  trackCalls,
  type IsolationCase,
  type Reach,
  type TenantPair,
} from './isolation.js';

export interface TestDatabase {
  /** This file's database name. */
  readonly name: string;
  /** Drizzle over the app_user pool. */
  readonly db: NodePgDatabase;
  /** Drizzle over the app_auth pool: the identity tables (accounts, sessions). */
  readonly authDb: NodePgDatabase;
  /** A pool connected as `role` (default app_user), created on first use. */
  pool(role?: DbRole): pg.Pool;
}

export function useTestDatabase(): TestDatabase {
  const { adminUrl, template, runId } = inject('platformDb');
  const pools = new Map<DbRole, pg.Pool>();
  let name: string | undefined;
  let db: NodePgDatabase | undefined;
  let authDb: NodePgDatabase | undefined;

  beforeAll(async () => {
    const fileDb = `pt_${runId}_${randomId()}`;
    await withAdmin(adminUrl, (client) => createDatabase(client, fileDb, { template }));
    name = fileDb;
  });

  afterAll(async () => {
    const all = [...pools.values()];
    pools.clear();
    db = undefined;
    authDb = undefined;
    // The database is dropped even if a pool fails to close; then the close error is reported.
    const closed = await Promise.allSettled(all.map((p) => closePool(p)));
    if (name !== undefined) {
      const fileDb = name;
      name = undefined;
      await withAdmin(adminUrl, (client) => dropDatabase(client, fileDb));
    }
    const failed = closed.find((r) => r.status === 'rejected');
    if (failed)
      throw new Error('useTestDatabase(): a pool did not close', { cause: failed.reason });
  });

  const ready = (): string => {
    if (name === undefined) {
      throw new Error('useTestDatabase(): the database is available inside tests and hooks only');
    }
    return name;
  };

  const pool = (role: DbRole = 'app_user'): pg.Pool => {
    const database = ready();
    let p = pools.get(role);
    if (!p) {
      p = createPool({ connectionString: roleUrl(adminUrl, role, database), max: 4 });
      pools.set(role, p);
    }
    return p;
  };

  return {
    get name() {
      return ready();
    },
    get db() {
      db ??= drizzle({ client: pool('app_user') });
      return db;
    },
    get authDb() {
      authDb ??= drizzle({ client: pool('app_auth') });
      return authDb;
    },
    pool,
  };
}
