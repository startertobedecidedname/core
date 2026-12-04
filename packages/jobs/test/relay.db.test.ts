// The outbox relay on its own, with no worker running (ROADMAP P0-12): each row becomes a pg-boss
// job of its own business; a row it cannot relay is rejected with a reason, never dropped; a row
// pg-boss refuses stays pending, and the business write it came with is untouched.
import { withBusiness, type Database } from '@platform/db';
import { createTestBusiness, useTestDatabase } from '@platform/db/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueueJob } from '../src/producer.js';
import { defineQueue, type QueueDefinition } from '../src/queues.js';
import { relayOutbox } from '../src/relay.js';
import { bareBoss, notePayload, TEST_QUEUES, urlFor } from './support.js';

const testDb = useTestDatabase();
const QUEUE_LIST = Object.values(TEST_QUEUES);

let boss: PgBoss;
let platform: pg.Pool;
let relayDb: Database;
let a: string;
let b: string;

async function job(id: string) {
  const { rows } = await platform.query<{ name: string; data: unknown }>(
    'select name, data from pgboss.job where id = $1',
    [id],
  );
  return rows[0];
}

async function outboxRow(business: string, id: string) {
  return withBusiness(testDb.db, business, async (ctx) => {
    const { rows } = await ctx.tx.execute<{ relayed: boolean; reject_code: string | null }>(
      sql`select relayed_at is not null as relayed, reject_code from job_outbox where id = ${id}`,
    );
    return rows[0];
  });
}

const relay = (queues: readonly QueueDefinition[] = QUEUE_LIST, errors: Error[] = []) =>
  relayOutbox(boss, relayDb, queues, (e) => errors.push(e));

beforeAll(async () => {
  platform = new pg.Pool({ connectionString: urlFor(testDb, 'app_platform'), max: 2 });
  relayDb = drizzle({ client: platform });
  boss = await bareBoss(testDb);
  for (const q of QUEUE_LIST) await boss.createQueue(q.name);
  a = (await createTestBusiness(testDb.db)).id;
  b = (await createTestBusiness(testDb.db)).id;
});

afterAll(async () => {
  await boss.stop({ graceful: false });
  await platform.end();
});

describe('relayOutbox()', () => {
  it('relays each row as a job of its own business, under the row id, once', async () => {
    const enqueue = (business: string, orderId: string) =>
      withBusiness(testDb.db, business, (ctx) =>
        enqueueJob(ctx, TEST_QUEUES.note, { orderId }, { key: orderId }),
      );
    const inA = await enqueue(a, 'o-a');
    const inB = await enqueue(b, 'o-b');
    const errors: Error[] = [];
    expect(await relay(QUEUE_LIST, errors)).toEqual({ relayed: 2, rejected: 0, failed: 0 });
    expect(errors).toEqual([]);
    expect(await job(inA.id)).toEqual({
      name: 'test.note',
      data: { businessId: a, payload: { orderId: 'o-a' } },
    });
    expect(await job(inB.id)).toEqual({
      name: 'test.note',
      data: { businessId: b, payload: { orderId: 'o-b' } },
    });
    expect(await outboxRow(a, inA.id)).toEqual({ relayed: true, reject_code: null });
    // Nothing is left to relay.
    expect(await relay()).toEqual({ relayed: 0, rejected: 0, failed: 0 });
  });

  it('rejects, never drops, a row with an unknown queue or an invalid payload', async () => {
    const insert = (queue: string, key: string, payload: string) =>
      withBusiness(testDb.db, a, async (ctx) => {
        const { rows } = await ctx.tx.execute<{ id: string }>(
          sql`insert into job_outbox (business_id, queue, key, payload)
              values (${a}, ${queue}, ${key}, ${payload}::jsonb) returning id`,
        );
        return rows[0]?.id ?? '';
      });
    const unknown = await insert('test.unknown', 'u', '{}');
    const invalid = await insert('test.note', 'i', '{"orderId":"Has Spaces"}');
    expect(await relay()).toEqual({ relayed: 0, rejected: 2, failed: 0 });
    expect(await outboxRow(a, unknown)).toEqual({ relayed: false, reject_code: 'unknown_queue' });
    expect(await outboxRow(a, invalid)).toEqual({
      relayed: false,
      reject_code: 'invalid_payload',
    });
    expect(await job(unknown)).toBeUndefined();
    expect(await job(invalid)).toBeUndefined();
  });

  it('keeps a row pending while pg-boss refuses it, without failing the business write', async () => {
    // A queue this code knows but no worker has created yet (a deploy in progress).
    const later = defineQueue('test.later', { scope: 'business', parse: notePayload });
    const { id, created } = await withBusiness(testDb.db, b, (ctx) =>
      enqueueJob(ctx, later, { orderId: 'o-later' }, { key: 'o-later' }),
    );
    expect(created).toBe(true);
    const errors: Error[] = [];
    expect(await relay([later], errors)).toEqual({ relayed: 0, rejected: 0, failed: 1 });
    expect(errors.map((e) => e.message)).toEqual(['Queue test.later does not exist']);
    expect(await outboxRow(b, id)).toEqual({ relayed: false, reject_code: null });
    await boss.createQueue('test.later');
    expect(await relay([later])).toEqual({ relayed: 1, rejected: 0, failed: 0 });
    expect(await outboxRow(b, id)).toEqual({ relayed: true, reject_code: null });
    expect((await job(id))?.name).toBe('test.later');
  });

  it('the database keeps a relay inside one business: FOR UPDATE applies the tenant policy', async () => {
    // The relay-scan policy shows app_platform every business's pending rows, but only to a plain
    // SELECT. Locking rows (as the relay does) must also pass the tenant policy, so even a relay
    // query without its business filter locks only its own business's rows.
    const enqueue = (business: string, key: string) =>
      withBusiness(testDb.db, business, (ctx) =>
        enqueueJob(ctx, TEST_QUEUES.note, { orderId: key }, { key }),
      );
    await enqueue(a, 'o-lock-a');
    await enqueue(b, 'o-lock-b');
    const seen = await withBusiness(relayDb, a, async (ctx) => {
      const pendingSql = sql`select business_id from job_outbox
        where relayed_at is null and rejected_at is null`;
      const plain = await ctx.tx.execute<{ business_id: string }>(pendingSql);
      const locked = await ctx.tx.execute<{ business_id: string }>(
        sql`${pendingSql} for update skip locked`,
      );
      return {
        plain: new Set(plain.rows.map((r) => r.business_id)),
        locked: new Set(locked.rows.map((r) => r.business_id)),
      };
    });
    expect(seen.plain).toEqual(new Set([a, b]));
    expect(seen.locked).toEqual(new Set([a]));
    await relay();
  });

  it('two relays at once send each row once', async () => {
    const ids = await withBusiness(testDb.db, a, async (ctx) => {
      const made = [];
      for (let i = 0; i < 20; i += 1) {
        made.push(
          (
            await enqueueJob(
              ctx,
              TEST_QUEUES.note,
              { orderId: `o-par-${String(i)}` },
              { key: `par-${String(i)}` },
            )
          ).id,
        );
      }
      return made;
    });
    const [x, y] = await Promise.all([relay(), relay()]);
    expect(x.relayed + y.relayed).toBe(20);
    const { rows } = await platform.query<{ n: number }>(
      'select count(*)::int as n from pgboss.job where id = any($1::uuid[])',
      [ids],
    );
    expect(rows[0]?.n).toBe(20);
  });
});
