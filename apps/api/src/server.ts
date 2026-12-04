// The API server: config and boot guards, the database role guard, then listen. The process entry
// point is main.ts (`pnpm --filter @platform/api start`).
import { databaseRoleViolations, pingDatabase } from '@platform/db';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from './app.js';
import { assertBootable, databasePoolOptions, loadConfig, type Config } from './config.js';

export interface RunningServer {
  readonly app: FastifyInstance;
  /** The address the server listens on. */
  readonly address: string;
  close(): Promise<void>;
}

/**
 * The API's pool, with every connection error reported to `onError` instead of crashing the
 * process. Without a listener, pg's 'error' event is an uncaught exception.
 * - An idle connection the database closes (a restart, a failover, an admin): the pool's own
 *   'error' event. The pool replaces the connection on next use; /ready shows the database.
 * - A checked-out connection whose session the server ends (the 60 s idle-transaction timeout, a
 *   failover): pg-pool listens only while a client is idle, so each client gets its own listener.
 *   The query in flight still fails, and the pool drops the broken client when it is released.
 */
export function createPool(
  config: Pick<Config, 'databaseUrl'>,
  onError: (error: Error, message: string) => void,
): pg.Pool {
  const pool = new pg.Pool(databasePoolOptions(config));
  pool.on('error', (error) => {
    onError(error, 'idle database connection failed');
  });
  pool.on('connect', (client) => {
    client.on('error', (error) => {
      onError(error, 'database connection failed while in use');
    });
  });
  return pool;
}

/**
 * Boots the API from `env`. Refuses to start, before listening, if the config is invalid, a
 * production boot guard fails (before connecting anywhere), or the database role could bypass RLS.
 */
export async function startServer(env: Record<string, string | undefined>): Promise<RunningServer> {
  const config = loadConfig(env);
  assertBootable(config);

  let app: FastifyInstance | undefined;
  const pool = createPool(config, (error, message) => {
    app?.log.error({ err: error }, message);
  });
  try {
    const violations = await databaseRoleViolations(pool);
    if (violations.length > 0) {
      throw new Error(
        `database role guard refused to start:\n${violations.map((v) => `- ${v}`).join('\n')}`,
      );
    }
    app = await buildApp({ config, readiness: { database: () => pingDatabase(pool) } });
    app.addHook('onClose', async () => {
      await pool.end();
    });
    const address = await app.listen({ host: config.host, port: config.port });
    const running = app;
    return { app: running, address, close: () => running.close() };
  } catch (error) {
    // Once the app exists, closing it ends the pool (its onClose hook).
    await (app ? app.close() : pool.end());
    throw error;
  }
}
