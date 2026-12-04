// Jobs (ARCHITECTURE §11). The queues themselves live in the `pgboss` schema, which pg-boss's own
// construction SQL creates in migration 0002; replay does not see that schema, so its grants are
// checked by packages/jobs tests. This file declares the one table of ours in `public`.
import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * The last time each worker heartbeat ran (a global table: no business data). The worker's
 * scheduled heartbeat job writes `beat_at` with the database's time, and `/ready` compares it with
 * the database's time, so the two never mix clocks (ARCHITECTURE §5).
 */
export const workerHeartbeats = pgTable(
  'worker_heartbeats',
  {
    /** Which heartbeat: `scheduler` (the scheduled job ran, so the scheduler and a worker are up). */
    name: text('name').primaryKey(),
    beatAt: timestamp('beat_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [check('worker_heartbeats_name_format', sql`name ~ '^[a-z][a-z0-9_]{0,63}$'`)],
);
