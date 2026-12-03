// Migration-replay gate (QUALITY §2 gate 5). Usage: pnpm db:replay
// Needs Postgres as a superuser: `pnpm db:up` locally, or DATABASE_ADMIN_URL.
import { replayGate } from '../replay.js';
import { adminUrlFromEnv } from '../roles.js';

process.exitCode = await replayGate(adminUrlFromEnv());
