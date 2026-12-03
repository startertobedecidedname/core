// The API process: config and boot guards, the database role guard, then listen. Run with
// `pnpm --filter @platform/api start`.
import { pathToFileURL } from 'node:url';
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
  try {
    const violations = await databaseRoleViolations(pool);
    if (violations.length > 0) {
      throw new Error(
        `database role guard refused to start:\n${violations.map((v) => `- ${v}`).join('\n')}`,
      );
    }
    const app = await buildApp({ config, readiness: { database: () => pingDatabase(pool) } });
    app.addHook('onClose', async () => {
      await pool.end();
    });
    const address = await app.listen({ host: config.host, port: config.port });
    return { app, address, close: () => app.close() };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await startServer(process.env);
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void server.close().then(() => process.exit(0));
    });
  }
}
