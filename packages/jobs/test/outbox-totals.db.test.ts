// The worker's outbox signal (ARCHITECTURE §11): outboxTotals() counts every pending row of every
// business and queue, and the rows held at least once, through the outbox-scan lookup. Counts and
// ages only, never a row's business, queue, key or payload.
import { outboxTotals, withBusiness, type Database } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueueJob } from '../src/producer.js';
import { relayOutbox } from '../src/relay.js';
import { bareBoss, TEST_QUEUES, urlFor } from './support.js';

const testDb = useTestDatabase();

let boss: PgBoss;
let platform: pg.Pool;
let relayDb: Database;

beforeAll(async () => {
  platform = new pg.Pool({ connectionString: urlFor(testDb, 'app_platform'), max: 2 });
  relayDb = drizzle({ client: platform });
  boss = await bareBoss(testDb);
  for (const q of Object.values(TEST_QUEUES)) await boss.createQueue(q.name);
});

afterAll(async () => {
  await boss.stop({ graceful: false });
  await platform.end();
});

describe('outboxTotals()', () => {
  it('counts pending and held rows across businesses and queues, counts only', async () => {
    expect(await outboxTotals(relayDb)).toEqual({ pending: 0, held: 0, oldestAgeSeconds: 0 });
    const a = (await createTestBusiness(testDb.db)).id;
    const b = (await createTestBusiness(testDb.db)).id;
    await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-t1' }, { key: 't1' }),
    );
    await withBusiness(testDb.db, b, async (ctx) => {
      // A payload this release refuses, and a queue it does not know.
      await ctx.tx.execute(
        sql`insert into job_outbox (business_id, queue, key, payload)
            values (${b}, 'test.note', 't2', '{"orderId":"Other Shape"}'::jsonb),
                   (${b}, 'test.newer', 't3', '{}'::jsonb)`,
      );
    });
    const before = await outboxTotals(relayDb);
    expect(before).toMatchObject({ pending: 3, held: 0 });
    expect(Object.keys(before).sort()).toEqual(['held', 'oldestAgeSeconds', 'pending']);
    expect(before.oldestAgeSeconds).toBeGreaterThanOrEqual(0);
    // The relay sends a's row, holds b's refused row, and never reads the unknown queue's.
    expect(await relayOutbox(boss, relayDb, Object.values(TEST_QUEUES), () => undefined)).toEqual({
      relayed: 1,
      held: 1,
      failed: 0,
    });
    expect(await outboxTotals(relayDb)).toMatchObject({ pending: 2, held: 1 });
    // The setting is transaction-local: outside the lookup, app_platform sees no row.
    const outside = await platform.query('select 1 from job_outbox');
    expect(outside.rows).toEqual([]);
  });
});
