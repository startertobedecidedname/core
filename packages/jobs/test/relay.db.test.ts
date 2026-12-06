// The outbox relay on its own, with no worker running (ROADMAP P0-12): each row becomes a pg-boss
// job of its own business; a row this release cannot send stays pending, never dropped, until a
// release that can sends it; a row pg-boss refuses stays pending, and the business write it came
// with is untouched; app_platform finds other businesses' rows only through the scan.
import { scanPendingOutbox, withBusiness, type Database } from '@platform/db';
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
    const { rows } = await ctx.tx.execute<{ relayed: boolean }>(
      sql`select relayed_at is not null as relayed from job_outbox where id = ${id}`,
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
    expect(await relay(QUEUE_LIST, errors)).toEqual({ relayed: 2, held: 0, failed: 0 });
    expect(errors).toEqual([]);
    expect(await job(inA.id)).toEqual({
      name: 'test.note',
      data: { businessId: a, payload: { orderId: 'o-a' } },
    });
    expect(await job(inB.id)).toEqual({
      name: 'test.note',
      data: { businessId: b, payload: { orderId: 'o-b' } },
    });
    expect(await outboxRow(a, inA.id)).toEqual({ relayed: true });
    // Nothing is left to relay.
    expect(await relay()).toEqual({ relayed: 0, held: 0, failed: 0 });
  });

  it('leaves a row of a queue this release does not know pending; a release that knows it sends it', async () => {
    // A rolling deploy: a newer API enqueued for a queue an older worker does not have.
    const newer = defineQueue('test.newer', { scope: 'business', parse: notePayload });
    const { id } = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, newer, { orderId: 'o-newer' }, { key: 'o-newer' }),
    );
    // A row of a known queue in the same business is relayed; the unknown one is not even read
    // (it is not a held payload: it waits in the backlog).
    const known = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-known' }, { key: 'o-known' }),
    );
    expect(await relay()).toEqual({ relayed: 1, held: 0, failed: 0 });
    expect(await outboxRow(a, known.id)).toEqual({ relayed: true });
    expect(await outboxRow(a, id)).toEqual({ relayed: false });
    expect(await job(id)).toBeUndefined();
    // The newer worker creates its queue before it relays.
    await boss.createQueue('test.newer');
    expect(await relay([...QUEUE_LIST, newer])).toEqual({ relayed: 1, held: 0, failed: 0 });
    expect(await outboxRow(a, id)).toEqual({ relayed: true });
    expect((await job(id))?.name).toBe('test.newer');
  });

  it('holds, never drops, a row whose payload this release cannot parse; a release that can sends it', async () => {
    // A newer release widened the payload: an older parser refuses it, a newer one accepts it.
    const { rows } = await withBusiness(testDb.db, b, (ctx) =>
      ctx.tx.execute<{ id: string }>(
        sql`insert into job_outbox (business_id, queue, key, payload)
            values (${b}, 'test.note', 'wider', '{"orderId":"o-wide","extra":1}'::jsonb)
            returning id`,
      ),
    );
    const id = rows[0]?.id ?? '';
    expect(await relay()).toEqual({ relayed: 0, held: 1, failed: 0 });
    expect(await outboxRow(b, id)).toEqual({ relayed: false });
    // Held: not tried again before its retry time, 1 s to 5 minutes away.
    const wait = await withBusiness(relayDb, b, async (ctx) => {
      const { rows: r } = await ctx.tx.execute<{ seconds: number }>(
        sql`select extract(epoch from next_attempt_at - now())::float8 as seconds
            from job_outbox where id = ${id}`,
      );
      return r[0]?.seconds ?? -1;
    });
    expect(wait).toBeGreaterThan(0.5);
    expect(wait).toBeLessThanOrEqual(300);
    const wider = { ...TEST_QUEUES.note, parse: (p: unknown) => p as { orderId: string } };
    expect(await relay([wider])).toEqual({ relayed: 0, held: 0, failed: 0 });
    // Once due, a release that can parse it sends it.
    await withBusiness(relayDb, b, (ctx) =>
      ctx.tx.execute(sql`update job_outbox set next_attempt_at = now() where id = ${id}`),
    );
    expect(await relay([wider])).toEqual({ relayed: 1, held: 0, failed: 0 });
    expect(await outboxRow(b, id)).toEqual({ relayed: true });
  });

  it('a held row is neither scanned nor read before its retry time', async () => {
    const c = (await createTestBusiness(testDb.db)).id;
    for (const key of ['nd-1', 'nd-2', 'nd-3']) {
      await withBusiness(testDb.db, c, (ctx) =>
        ctx.tx.execute(
          sql`insert into job_outbox (business_id, queue, key, payload)
              values (${c}, 'test.note', ${key}, '{"orderId":"Other Shape"}'::jsonb)`,
        ),
      );
    }
    // Held an hour ago, not due for another hour.
    await withBusiness(relayDb, c, (ctx) =>
      ctx.tx.execute(sql`update job_outbox set next_attempt_at = now() + interval '1 hour'`),
    );
    const scanned = await scanPendingOutbox(relayDb, 1000, ['test.note']);
    expect(scanned.map((x) => x.businessId)).not.toContain(c);
    // A valid row makes the business due: only that row is read.
    const valid = await withBusiness(testDb.db, c, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-nd' }, { key: 'o-nd' }),
    );
    expect(
      (await scanPendingOutbox(relayDb, 1000, ['test.note'])).find((x) => x.businessId === c),
    ).toMatchObject({ due: 1 });
    expect(await relay()).toEqual({ relayed: 1, held: 0, failed: 0 });
    expect(await outboxRow(c, valid.id)).toEqual({ relayed: true });
    const waits = await withBusiness(relayDb, c, async (ctx) => {
      const { rows } = await ctx.tx.execute<{ minutes: number }>(
        sql`select extract(epoch from next_attempt_at - now())::float8 / 60 as minutes
            from job_outbox where relayed_at is null`,
      );
      return rows.map((r) => r.minutes);
    });
    expect(waits).toHaveLength(3);
    for (const minutes of waits) expect(minutes).toBeGreaterThan(50);
  });

  it('keeps a row pending while pg-boss refuses it, without failing the business write', async () => {
    // A queue this code knows but no worker has created yet (a deploy in progress).
    const later = defineQueue('test.later', { scope: 'business', parse: notePayload });
    const { id, created } = await withBusiness(testDb.db, b, (ctx) =>
      enqueueJob(ctx, later, { orderId: 'o-later' }, { key: 'o-later' }),
    );
    expect(created).toBe(true);
    const errors: Error[] = [];
    expect(await relay([later], errors)).toEqual({ relayed: 0, held: 0, failed: 1 });
    // The business id and the error's name and code only: a driver message can quote a value.
    expect(errors.map((e) => e.message)).toEqual([
      `relay: a send failed in business ${b} (Error [PGBOSS_QUEUE_NOT_FOUND])`,
    ]);
    expect(await outboxRow(b, id)).toEqual({ relayed: false });
    // The refused row backs off like a held one, so it never keeps its business at the front.
    expect(await retryInSeconds(b, id)).toBeGreaterThan(0.5);
    await boss.createQueue('test.later');
    expect(await relay([later])).toEqual({ relayed: 0, held: 0, failed: 0 });
    await makeDue(b, id);
    expect(await relay([later])).toEqual({ relayed: 1, held: 0, failed: 0 });
    expect(await outboxRow(b, id)).toEqual({ relayed: true });
    expect((await job(id))?.name).toBe('test.later');
  });

  it('app_platform sees other businesses only through the scan, and then only ids and counts', async () => {
    const enqueue = (business: string, key: string) =>
      withBusiness(testDb.db, business, (ctx) =>
        enqueueJob(ctx, TEST_QUEUES.note, { orderId: key }, { key }),
      );
    await enqueue(a, 'o-scope-a');
    await enqueue(b, 'o-scope-b');
    // Without the scan's setting, app_platform sees no pending row outside a business context,
    // and only its own business's inside one, to a plain SELECT and to FOR UPDATE alike.
    const outside = await platform.query('select 1 from job_outbox');
    expect(outside.rows).toEqual([]);
    const seen = await withBusiness(relayDb, a, async (ctx) => {
      const pendingSql = sql`select business_id from job_outbox where relayed_at is null`;
      const plain = await ctx.tx.execute<{ business_id: string }>(pendingSql);
      const locked = await ctx.tx.execute<{ business_id: string }>(
        sql`${pendingSql} for update skip locked`,
      );
      return {
        plain: new Set(plain.rows.map((r) => r.business_id)),
        locked: new Set(locked.rows.map((r) => r.business_id)),
      };
    });
    expect(seen).toEqual({ plain: new Set([a]), locked: new Set([a]) });
    // The scan names both businesses, with counts and ages only.
    const scanned = await scanPendingOutbox(relayDb, 10, ['test.note']);
    expect(new Set(scanned.map((x) => x.businessId))).toEqual(new Set([a, b]));
    for (const row of scanned) {
      expect(Object.keys(row).sort()).toEqual(['businessId', 'due', 'oldestAgeSeconds']);
    }
    // The setting is transaction-local: it is gone after the scan, on the scan's own connection.
    const single = new pg.Pool({ connectionString: urlFor(testDb, 'app_platform'), max: 1 });
    try {
      await scanPendingOutbox(drizzle({ client: single }), 10, ['test.note']);
      const after = await single.query<{ v: string | null }>(
        "select current_setting('app.outbox_scan', true) as v",
      );
      expect(['', null]).toContain(after.rows[0]?.v);
    } finally {
      await single.end();
    }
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

  it('skips rows another relay has locked, without waiting for them', async () => {
    const { id } = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-locked' }, { key: 'o-locked' }),
    );
    const holder = await platform.connect();
    try {
      await holder.query('begin');
      await holder.query("select set_config('app.business_id', $1, true)", [a]);
      await holder.query('select 1 from job_outbox where id = $1 for update', [id]);
      const started = Date.now();
      expect(await relay()).toEqual({ relayed: 0, held: 0, failed: 0 });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(await job(id)).toBeUndefined();
    } finally {
      await holder.query('rollback');
      holder.release();
    }
    expect(await relay()).toEqual({ relayed: 1, held: 0, failed: 0 });
  });

  it("a failed send backs off that row alone; the business's other rows are relayed", async () => {
    const later = defineQueue('test.later2', { scope: 'business', parse: notePayload });
    const failing = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, later, { orderId: 'o-fail' }, { key: 'o-fail' }),
    );
    const fine = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-fine' }, { key: 'o-fine' }),
    );
    const errors: Error[] = [];
    expect(await relay([...QUEUE_LIST, later], errors)).toEqual({
      relayed: 1,
      held: 0,
      failed: 1,
    });
    expect(errors).toHaveLength(1);
    expect(await outboxRow(a, fine.id)).toEqual({ relayed: true });
    expect((await job(fine.id))?.name).toBe('test.note');
    expect(await outboxRow(a, failing.id)).toEqual({ relayed: false });
    expect(await job(failing.id)).toBeUndefined();
    expect(await retryInSeconds(a, failing.id)).toBeGreaterThan(0.5);
    // Settled, so later tests start clean.
    await boss.createQueue('test.later2');
    await makeDue(a, failing.id);
    expect(await relay([...QUEUE_LIST, later])).toEqual({ relayed: 1, held: 0, failed: 0 });
  });

  it('a send that fails inside the database is undone alone, by its savepoint', async () => {
    // pg-boss's insert fails in SQL for this row only, which would abort a transaction without one.
    const owner = testDb.pool('app_owner');
    await owner.query(
      `alter table pgboss.job_common add constraint test_refuse_one
         check (coalesce(data->'payload'->>'orderId', '') <> 'o-sqlfail')`,
    );
    try {
      const failing = await withBusiness(testDb.db, a, (ctx) =>
        enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-sqlfail' }, { key: 'o-sqlfail' }),
      );
      const fine = await withBusiness(testDb.db, a, (ctx) =>
        enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-sqlfine' }, { key: 'o-sqlfine' }),
      );
      const errors: Error[] = [];
      expect(await relay(QUEUE_LIST, errors)).toEqual({ relayed: 1, held: 0, failed: 1 });
      expect(errors.map((e) => e.message)).toEqual([
        expect.stringMatching(
          new RegExp(`^relay: a send failed in business ${a} \\(\\w+ \\[23514\\]\\)$`),
        ),
      ]);
      expect(await outboxRow(a, fine.id)).toEqual({ relayed: true });
      expect(await outboxRow(a, failing.id)).toEqual({ relayed: false });
      expect(await retryInSeconds(a, failing.id)).toBeGreaterThan(0.5);
    } finally {
      await owner.query('alter table pgboss.job_common drop constraint test_refuse_one');
    }
    // Settled, so later tests start clean.
    await relay(QUEUE_LIST);
    await withBusiness(relayDb, a, (ctx) =>
      ctx.tx.execute(sql`update job_outbox set next_attempt_at = now() where relayed_at is null`),
    );
    expect((await relay(QUEUE_LIST)).relayed).toBe(1);
  });

  it('a send whose queue was removed after pg-boss cached it is undone alone (deferred keys)', async () => {
    // pg-boss checks a job's queue by a foreign key it defers to commit; a send to a queue removed
    // after pg-boss cached it would otherwise fail the whole business's transaction at commit.
    const gone = defineQueue('test.gone', { scope: 'business', parse: notePayload });
    await boss.createQueue('test.gone');
    await boss.send('test.gone', { cached: true });
    const owner = testDb.pool('app_owner');
    await owner.query(`delete from pgboss.job where name = 'test.gone'`);
    await owner.query(`delete from pgboss.queue where name = 'test.gone'`);
    const failing = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, gone, { orderId: 'o-gone' }, { key: 'o-gone' }),
    );
    const fine = await withBusiness(testDb.db, a, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-kept' }, { key: 'o-kept' }),
    );
    const errors: Error[] = [];
    expect(await relay([...QUEUE_LIST, gone], errors)).toEqual({
      relayed: 1,
      held: 0,
      failed: 1,
    });
    expect(await outboxRow(a, fine.id)).toEqual({ relayed: true });
    expect(await outboxRow(a, failing.id)).toEqual({ relayed: false });
    expect(await retryInSeconds(a, failing.id)).toBeGreaterThan(0.5);
    // Settled, so later tests start clean.
    await withBusiness(relayDb, a, (ctx) =>
      ctx.tx.execute(sql`update job_outbox set relayed_at = now() where id = ${failing.id}`),
    );
  });

  it("sends the stored payload, never the parser's output", async () => {
    // An older release's parser that accepts a newer payload but drops what it does not know.
    const lenient = {
      ...TEST_QUEUES.note,
      parse: (p: unknown) => ({ orderId: (p as { orderId: string }).orderId }),
    };
    const { rows } = await withBusiness(testDb.db, a, (ctx) =>
      ctx.tx.execute<{ id: string }>(
        sql`insert into job_outbox (business_id, queue, key, payload)
            values (${a}, 'test.note', 'o-wide', '{"orderId":"o-wide","extra":7}'::jsonb)
            returning id`,
      ),
    );
    const id = rows[0]?.id ?? '';
    expect(await relay([lenient])).toEqual({ relayed: 1, held: 0, failed: 0 });
    expect(await job(id)).toEqual({
      name: 'test.note',
      data: { businessId: a, payload: { orderId: 'o-wide', extra: 7 } },
    });
  });

  it("the scan's setting shows nothing beyond the business inside a business context", async () => {
    await withBusiness(testDb.db, b, (ctx) =>
      enqueueJob(ctx, TEST_QUEUES.note, { orderId: 'o-fence' }, { key: 'o-fence' }),
    );
    const seen = await withBusiness(relayDb, a, async (ctx) => {
      await ctx.tx.execute(sql`select set_config('app.outbox_scan', 'on', true)`);
      const { rows } = await ctx.tx.execute<{ business_id: string }>(
        sql`select business_id from job_outbox where relayed_at is null`,
      );
      return new Set(rows.map((r) => r.business_id));
    });
    expect(seen.has(b)).toBe(false);
    await relay();
  });

  it("withBusiness() refuses a connection that carries the scan's setting", async () => {
    const tainted = new pg.Pool({
      connectionString: urlFor(testDb, 'app_platform'),
      max: 1,
      options: '-c app.outbox_scan=on',
    });
    try {
      await expect(
        withBusiness(drizzle({ client: tainted }), a, () => Promise.resolve()),
      ).rejects.toThrow(/already carries/);
    } finally {
      await tainted.end();
    }
  });
});

/** Seconds until a pending row is tried again (negative or null when it is due). */
async function retryInSeconds(business: string, id: string): Promise<number> {
  return withBusiness(relayDb, business, async (ctx) => {
    const { rows } = await ctx.tx.execute<{ seconds: number | null }>(
      sql`select extract(epoch from next_attempt_at - now())::float8 as seconds
          from job_outbox where id = ${id}`,
    );
    return rows[0]?.seconds ?? -1;
  });
}

/** Makes a backed-off row due now (as the worker role may). */
async function makeDue(business: string, id: string): Promise<void> {
  await withBusiness(relayDb, business, (ctx) =>
    ctx.tx.execute(sql`update job_outbox set next_attempt_at = now() where id = ${id}`),
  );
}
