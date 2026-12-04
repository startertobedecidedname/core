// The relay serves the longest-waiting businesses first, so businesses that keep enqueueing can
// never starve the rest (more businesses than one pass takes).
import { withBusiness, type Database } from '@platform/db';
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
// One more than a pass takes, plus a few.
const BUSINESSES = 55;

let boss: PgBoss;
let platform: pg.Pool;
let relayDb: Database;
const businesses: string[] = [];

const enqueue = (business: string, key: string) =>
  withBusiness(testDb.db, business, (ctx) =>
    enqueueJob(ctx, TEST_QUEUES.note, { orderId: key }, { key }),
  );

async function pendingIn(business: string): Promise<number> {
  return withBusiness(testDb.db, business, async (ctx) => {
    const { rows } = await ctx.tx.execute<{ n: number }>(
      sql`select count(*)::int as n from job_outbox where relayed_at is null`,
    );
    return rows[0]?.n ?? -1;
  });
}

beforeAll(async () => {
  platform = new pg.Pool({ connectionString: urlFor(testDb, 'app_platform'), max: 2 });
  relayDb = drizzle({ client: platform });
  boss = await bareBoss(testDb);
  await boss.createQueue(TEST_QUEUES.note.name);
  for (let i = 0; i < BUSINESSES; i += 1) businesses.push((await createTestBusiness(testDb.db)).id);
});

afterAll(async () => {
  await boss.stop({ graceful: false });
  await platform.end();
});

describe('relay fairness', () => {
  it('serves the longest-waiting businesses first, whatever the others keep enqueueing', async () => {
    const relay = () => relayOutbox(boss, relayDb, Object.values(TEST_QUEUES), () => undefined);
    // One row each, oldest first in the order of the list.
    for (const [i, business] of businesses.entries()) await enqueue(business, `first-${String(i)}`);
    // A pass takes 50: the 50 longest-waiting.
    expect((await relay()).relayed).toBe(50);
    const early = businesses.slice(0, 50);
    const late = businesses.slice(50);
    for (const business of early) expect(await pendingIn(business)).toBe(0);
    for (const business of late) expect(await pendingIn(business)).toBe(1);
    // The 50 that were served enqueue again; the 5 still waiting have the oldest rows now.
    for (const [i, business] of early.entries()) await enqueue(business, `again-${String(i)}`);
    await relay();
    for (const business of late) expect(await pendingIn(business)).toBe(0);
    // Drain what is left, so the next test starts empty.
    await relay();
    for (const business of businesses) expect(await pendingIn(business)).toBe(0);
  });

  it('rows this release cannot send never take the places of rows it can', async () => {
    const relay = () => relayOutbox(boss, relayDb, Object.values(TEST_QUEUES), () => undefined);
    // Older rows of a queue this release does not know, in more businesses than a pass takes.
    for (const [i, business] of businesses.slice(0, 52).entries()) {
      await withBusiness(testDb.db, business, (ctx) =>
        ctx.tx.execute(
          sql`insert into job_outbox (business_id, queue, key, payload)
              values (${business}, 'test.newer', ${`newer-${String(i)}`}, '{}'::jsonb)`,
        ),
      );
    }
    const last = businesses[54] ?? '';
    await enqueue(last, 'known');
    expect((await relay()).relayed).toBe(1);
    expect(await pendingIn(last)).toBe(0);
  });
});
