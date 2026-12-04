// Migration replay (QUALITY §2 gate 5): apply every migration to an empty database, then diff the
// result against the Drizzle schema definition. Any difference is drift.
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { createDatabase, dropDatabase, ensureRoles, randomId, withAdmin } from './admin.js';
import { runMigrations } from './migrate.js';
import { closePool, createPool } from './pool.js';
import { roleUrl } from './roles.js';
import * as appSchema from './schema/index.js';

/**
 * Creates an empty database, runs every migration on it as app_owner, calls `fn` with a
 * connection to it, then drops it. The database is dropped even if `fn` fails or its connections
 * do not close in `closeTimeoutMs`; `fn`'s own error wins over a close error.
 */
export async function replayMigrations<T>(
  adminUrl: string,
  fn: (db: NodePgDatabase, owner: pg.Pool) => Promise<T>,
  { closeTimeoutMs }: { closeTimeoutMs?: number } = {},
): Promise<T> {
  const name = `pt_replay_${randomId()}`;
  await withAdmin(adminUrl, async (client) => {
    await ensureRoles(client);
    await createDatabase(client, name);
  });
  const ownerUrl = roleUrl(adminUrl, 'app_owner', name);
  const owner = createPool({ connectionString: ownerUrl, max: 2 });
  // Closes the pool and drops the database whatever happened; returns the close error, if any.
  const cleanUp = async (): Promise<unknown> => {
    const closeError = await closePool(
      owner,
      closeTimeoutMs === undefined ? {} : { timeoutMs: closeTimeoutMs },
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    await withAdmin(adminUrl, (client) => dropDatabase(client, name));
    return closeError;
  };
  let value: T;
  try {
    await runMigrations(ownerUrl);
    value = await fn(drizzle({ client: owner }), owner);
  } catch (error) {
    // fn's own error is the one that matters: a close or drop failure must not replace it.
    await cleanUp().catch(() => undefined);
    throw error;
  }
  const closeError = await cleanUp();
  if (closeError !== undefined) {
    throw new Error('replayMigrations(): the database connections did not close', {
      cause: closeError,
    });
  }
  return value;
}

/**
 * The SQL that would bring the database to match `schema` (by default the app schema). Empty
 * means no drift. Covers the `public` schema; the migrator's own journal lives elsewhere.
 */
export async function schemaDrift(
  db: NodePgDatabase,
  schema: Record<string, unknown> = appSchema,
): Promise<string[]> {
  const { pushSchema } = await import('drizzle-kit/api');
  try {
    const { statementsToExecute } = await pushSchema(schema, db);
    return statementsToExecute;
  } catch (error) {
    // drizzle-kit asks a question when a change is ambiguous (a rename or a drop and an add).
    // Without a terminal it throws instead. Either way the database and the schema differ.
    const message = (error as Error).message;
    if (/TTY|prompt/i.test(message)) {
      return [
        `-- ambiguous change (for example a renamed column or table) that drizzle-kit cannot ` +
          `resolve without a decision: ${message}`,
      ];
    }
    throw error;
  }
}

/** The replay gate behind `pnpm db:replay`: returns the exit code, 1 on any drift. */
export async function replayGate(
  adminUrl: string,
  options: { schema?: Record<string, unknown>; log?: (line: string) => void } = {},
): Promise<number> {
  const log =
    options.log ??
    ((line: string) => {
      console.error(line);
    });
  const drift = await replayMigrations(adminUrl, (db) => schemaDrift(db, options.schema));
  if (drift.length === 0) {
    log('Migration replay passed: the migrated database matches the schema.');
    return 0;
  }
  log('Migration replay failed: the migrated database differs from the schema.');
  log('SQL that would make the database match packages/db/src/schema:');
  for (const statement of drift) log(`  ${statement}`);
  log('Add or fix a migration (pnpm --filter @platform/db db:generate), or fix the schema.');
  return 1;
}
