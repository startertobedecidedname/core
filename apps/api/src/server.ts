// The API server: config and boot guards, the database role guard, then listen. The process entry
// point is main.ts (`pnpm --filter @platform/api start`).
import { databaseRoleViolations, pingDatabase } from '@platform/db';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from './app.js';
import { assertBootable, loadConfig } from './config.js';

export interface RunningServer {
  readonly app: FastifyInstance;
  /** The address the server listens on. */
  readonly address: string;
  close(): Promise<void>;
}

/**
 * Boots the API from `env`. Refuses to start, before listening, if the config is invalid, a
 * production boot guard fails (before connecting anywhere), or the database role could bypass RLS.
 */
export async function startServer(env: Record<string, string | undefined>): Promise<RunningServer> {
  const config = loadConfig(env);
  assertBootable(config);

  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  let app: FastifyInstance | undefined;
  // An idle connection the database closes (a restart, a failover, an admin) is reported here.
  // Without a listener, pg's 'error' event would crash the process. The pool replaces the
  // connection on next use, and /ready shows whether the database is reachable.
  pool.on('error', (error) => {
    app?.log.error({ err: error }, 'idle database connection failed');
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
