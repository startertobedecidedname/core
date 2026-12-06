// Dead-letter depth (ARCHITECTURE §11): how many jobs wait in each dead-letter queue. Nothing works
// a dead-letter queue, so its jobs stay there (kept DEAD_LETTER_RETENTION_SECONDS) until someone
// looks. This is the signal an alert or an ops check reads; counts only, never job data.
import type pg from 'pg';
import { PGBOSS_SCHEMA } from './construction.js';
import type { QueueDefinition } from './queues.js';

/**
 * The number of jobs waiting in each queue's dead-letter queue, keyed by queue name; a queue with
 * none (or no dead-letter queue) is absent. Runs as app_platform.
 */
export async function deadLetterDepth(
  db: Pick<pg.Pool, 'query'>,
  queues: readonly QueueDefinition[],
): Promise<Record<string, number>> {
  const dead = queues.flatMap((q) => (q.deadLetter === null ? [] : [q.deadLetter]));
  const { rows } = await db.query<{ name: string; n: number }>(
    `select name, count(*)::int as n from ${PGBOSS_SCHEMA}.job
     where name = any($1::text[]) and state < 'active'
     group by name`,
    [dead],
  );
  const depth: Record<string, number> = {};
  for (const queue of queues) {
    const n = rows.find((r) => r.name === queue.deadLetter)?.n;
    if (n !== undefined) depth[queue.name] = n;
  }
  return depth;
}
