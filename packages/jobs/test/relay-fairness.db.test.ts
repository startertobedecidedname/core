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

  it('held rows give up their places: more held businesses than a pass takes, then a valid row', async () => {
    const relay = () => relayOutbox(boss, relayDb, Object.values(TEST_QUEUES), () => undefined);
    // A rollback: 52 businesses hold a row of a known queue in a shape this release refuses.
    const holders = businesses.slice(0, 52);
    for (const [i, business] of holders.entries())
      await insertRefused(business, `held-${String(i)}`);
    const late = businesses[54] ?? '';
    await enqueue(late, 'late');
    try {
      // Pass 1 takes the 50 longest-waiting, all holders: each is held and steps back.
      expect(await relay()).toEqual({ relayed: 0, held: 50, failed: 0 });
      expect(await relayedKey(late, 'late')).toBe(false);
      // Pass 2 serves the valid row, and reads the two holders pass 1 did not reach (older than it,
      // never held); the 50 held ones are not due again yet.
      expect(await relay()).toEqual({ relayed: 1, held: 2, failed: 0 });
      expect(await relayedKey(late, 'late')).toBe(true);
    } finally {
      await settle([...holders, late]);
    }
  });

  it("held rows give up their places: more held rows than a pass reads, ahead of a business's valid row", async () => {
    const relay = () => relayOutbox(boss, relayDb, Object.values(TEST_QUEUES), () => undefined);
    const business = businesses[53] ?? '';
    for (let i = 0; i < 101; i += 1) await insertRefused(business, `many-${String(i)}`);
    await enqueue(business, 'behind');
    try {
      // Pass 1 reads 100 rows, all refused.
      expect(await relay()).toEqual({ relayed: 0, held: 100, failed: 0 });
      expect(await relayedKey(business, 'behind')).toBe(false);
      // Pass 2 reads the valid row: it has been due longer than any held row due again.
      expect((await relay()).relayed).toBe(1);
      expect(await relayedKey(business, 'behind')).toBe(true);
    } finally {
      await settle([business]);
    }
  });
});

// A row of a known queue whose payload the queue's parser refuses (a shape from another release).
async function insertRefused(business: string, key: string): Promise<void> {
  await withBusiness(testDb.db, business, (ctx) =>
    ctx.tx.execute(
      sql`insert into job_outbox (business_id, queue, key, payload)
          values (${business}, 'test.note', ${key}, '{"orderId":"Other Shape"}'::jsonb)`,
    ),
  );
}

async function relayedKey(business: string, key: string): Promise<boolean> {
  return withBusiness(testDb.db, business, async (ctx) => {
    const { rows } = await ctx.tx.execute<{ relayed: boolean }>(
      sql`select relayed_at is not null as relayed from job_outbox where key = ${key}`,
    );
    return rows[0]?.relayed ?? false;
  });
}

// Marks the businesses' pending rows of the known queue relayed (as the worker role may), so later
// tests start clean.
async function settle(list: readonly string[]): Promise<void> {
  for (const business of list) {
    await withBusiness(relayDb, business, (ctx) =>
      ctx.tx.execute(
        sql`update job_outbox set relayed_at = now()
            where relayed_at is null and queue = 'test.note'`,
      ),
    );
  }
}
