// withBusiness(): sets the tenant context for one transaction only, and validates the id first.
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { businesses } from '../src/schema/tenancy.js';
import { withBusiness, type Database } from '../src/tenancy/context.js';
import { createTestBusiness, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

let aId: string;
let bId: string;

beforeAll(async () => {
  aId = (await createTestBusiness(testDb.db)).id;
  bId = (await createTestBusiness(testDb.db)).id;
});

/** A Drizzle database over a pool with exactly one connection, so every use shares it. */
function singleConnection(): { db: Database; end: () => Promise<void> } {
  const { connectionString } = testDb.pool().options;
  const pool = new pg.Pool({ connectionString, max: 1 });
  return { db: drizzle({ client: pool }), end: () => pool.end() };
}

const visibleIds = async (db: Database | Parameters<Parameters<Database['transaction']>[0]>[0]) =>
  (await db.select({ id: businesses.id }).from(businesses)).map((r) => r.id);

describe('createBusiness()', () => {
  it('creates an inactive business that only its own context can see', async () => {
    const created = await createTestBusiness(testDb.db, { locale: 'ne-np' });
    expect(created.status).toBe('inactive');
    expect(created.locale).toBe('ne-NP');
    expect(await withBusiness(testDb.db, created.id, (ctx) => visibleIds(ctx.tx))).toEqual([
      created.id,
    ]);
    expect(await withBusiness(testDb.db, aId, (ctx) => visibleIds(ctx.tx))).toEqual([aId]);
  });
});

describe('withBusiness()', () => {
  it("sets the context: inside, only that business's rows are visible", async () => {
    const seen = await withBusiness(testDb.db, aId, async (ctx) => {
      const setting = await ctx.tx.execute<{ s: string }>(
        sql`select current_setting('app.business_id') as s`,
      );
      return { setting: setting.rows[0]?.s, ids: await visibleIds(ctx.tx), ctxId: ctx.businessId };
    });
    expect(seen).toEqual({ setting: aId, ids: [aId], ctxId: aId });
  });

  it('accepts an upper-case UUID and hands the canonical form to fn', async () => {
    const id = await withBusiness(testDb.db, aId.toUpperCase(), (ctx) =>
      Promise.resolve(ctx.businessId),
    );
    expect(id).toBe(aId);
  });

  it.each([
    ['undefined', undefined],
    ['an empty string', ''],
    ['a non-UUID', 'not-a-uuid'],
    ['a UUID with SQL appended', '00000000-0000-0000-0000-000000000000; select 1'],
  ])('refuses %s before running anything', async (_label, id) => {
    let ran = false;
    await expect(
      withBusiness(testDb.db, id as string, () => {
        ran = true;
        return Promise.resolve();
      }),
    ).rejects.toThrow(TypeError);
    expect(ran).toBe(false);
  });

  it('does not leak the context to the next use of the connection after a commit', async () => {
    const { db, end } = singleConnection();
    try {
      expect(await withBusiness(db, aId, (ctx) => visibleIds(ctx.tx))).toEqual([aId]);
      expect(await visibleIds(db)).toEqual([]);
    } finally {
      await end();
    }
  });

  it('does not leak the context after a rollback', async () => {
    const { db, end } = singleConnection();
    try {
      await expect(
        withBusiness(db, aId, async (ctx) => {
          expect(await visibleIds(ctx.tx)).toEqual([aId]);
          throw new Error('roll back');
        }),
      ).rejects.toThrow('roll back');
      expect(await visibleIds(db)).toEqual([]);
    } finally {
      await end();
    }
  });

  it('keeps concurrent transactions for different businesses apart', async () => {
    const [seenA, seenB] = await Promise.all([
      withBusiness(testDb.db, aId, (ctx) => visibleIds(ctx.tx)),
      withBusiness(testDb.db, bId, (ctx) => visibleIds(ctx.tx)),
    ]);
    expect(seenA).toEqual([aId]);
    expect(seenB).toEqual([bId]);
  });
});
