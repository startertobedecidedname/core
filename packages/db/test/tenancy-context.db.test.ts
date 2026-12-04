// withBusiness(): sets the tenant context for one transaction only, and validates the id first.
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { closePool, createPool } from '../src/pool.js';
import { businesses } from '../src/schema/tenancy.js';
import { updateBusiness } from '../src/tenancy/businesses.js';
import { withBusiness, type Database, type TenantTransaction } from '../src/tenancy/context.js';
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
  const pool = createPool({ connectionString, max: 1 });
  return { db: drizzle({ client: pool }), end: () => closePool(pool) };
}

/** An error's message and its causes' messages (Drizzle wraps a failed query's error as its cause). */
const causes = (e: unknown): string =>
  e instanceof Error ? [e.message, causes(e.cause)].filter(Boolean).join(' <- ') : '';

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

describe('withBusiness() refuses unsafe uses', () => {
  it('refuses to run inside another transaction (the setting would outlive the inner call)', async () => {
    await expect(
      withBusiness(testDb.db, aId, (ctx) =>
        withBusiness(ctx.tx as unknown as Database, bId, () => Promise.resolve('crossed')),
      ),
    ).rejects.toThrow(/inside another transaction/);
  });

  it('refuses a database over a single client (concurrent calls would share one connection)', async () => {
    const client = new pg.Client({ connectionString: testDb.pool().options.connectionString });
    await client.connect();
    try {
      await expect(
        withBusiness(drizzle({ client }) as unknown as Database, aId, () => Promise.resolve()),
      ).rejects.toThrow(/needs a pool/);
    } finally {
      await client.end();
    }
  });

  it('makes the context unusable once fn has settled', async () => {
    const kept = await withBusiness(testDb.db, aId, (ctx) => Promise.resolve(ctx));
    expect(kept.businessId).toBe(aId);
    expect(() => kept.tx).toThrow(/no longer valid/);
  });

  it('makes a transaction taken out of the context unusable once fn has settled', async () => {
    const { db, end } = singleConnection();
    try {
      let kept: TenantTransaction | undefined;
      await withBusiness(db, aId, ({ tx }) => {
        kept = tx;
        return Promise.resolve();
      });
      // The same pooled connection now runs B's transaction: the kept one must not reach it.
      const seen = await withBusiness(db, bId, async () => {
        if (!kept) throw new Error('nothing kept');
        return kept.select({ id: businesses.id }).from(businesses);
      }).catch((e: unknown) => e);
      expect(seen).toBeInstanceOf(Error);
      expect(causes(seen)).toMatch(/no longer valid/);
      // The connection itself is unharmed.
      expect(await withBusiness(db, bId, (ctx) => visibleIds(ctx.tx))).toEqual([bId]);
    } finally {
      await end();
    }
  });

  it('makes a query built inside fn but run after it unusable', async () => {
    const { db, end } = singleConnection();
    try {
      let late: Promise<unknown> | undefined;
      await withBusiness(db, aId, (ctx) => {
        const query = ctx.tx.select({ id: businesses.id }).from(businesses);
        // The rejection is caught where it is made: withBusiness() can take longer than 20 ms.
        late = new Promise((resolve) => setTimeout(resolve, 20))
          .then(() => query)
          .catch((e: unknown) => e);
        return Promise.resolve();
      });
      expect(causes(await late)).toMatch(/no longer valid/);
    } finally {
      await end();
    }
  });

  it('refuses a connection that already carries a tenant setting (set at session level)', async () => {
    const { connectionString } = testDb.pool().options;
    const pool = createPool({ connectionString, max: 1, options: `-c app.business_id=${bId}` });
    try {
      await expect(
        withBusiness(drizzle({ client: pool }), aId, () => Promise.resolve()),
      ).rejects.toThrow(/already carries a tenant setting/);
    } finally {
      await closePool(pool);
    }
  });

  it('closes a refused connection instead of returning it to the pool', async () => {
    const { connectionString } = testDb.pool().options;
    const pool = createPool({ connectionString, max: 1 });
    try {
      await pool.query(`select set_config('app.business_id', $1, false)`, [bId]);
      await expect(
        withBusiness(drizzle({ client: pool }), aId, () => Promise.resolve()),
      ).rejects.toThrow(/already carries a tenant setting/);
      const { rows } = await pool.query<{ s: string | null }>(
        `select current_setting('app.business_id', true) as s`,
      );
      expect(rows[0]?.s ?? '').toBe('');
    } finally {
      await closePool(pool);
    }
  });

  it('never returns a connection that still carries a setting after the transaction', async () => {
    const { connectionString } = testDb.pool().options;
    const pool = createPool({ connectionString, max: 1 });
    try {
      // fn ends the transaction itself and leaves a session-level setting behind.
      await withBusiness(drizzle({ client: pool }), aId, async (ctx) => {
        await ctx.tx.execute(sql`commit`);
        await ctx.tx.execute(sql`select set_config('app.business_id', ${aId}, false)`);
      }).catch(() => undefined);
      const { rows } = await pool.query<{ s: string | null }>(
        `select current_setting('app.business_id', true) as s`,
      );
      expect(rows[0]?.s ?? '').toBe('');
      expect((await pool.query('select id from businesses')).rows).toEqual([]);
    } finally {
      await closePool(pool);
    }
  });

  it('accepts a pool from another copy of pg (judged by shape, not class)', async () => {
    const { connectionString } = testDb.pool().options;
    const real = createPool({ connectionString, max: 1 });
    class Pool {
      totalCount = 0;
      connect() {
        return real.connect();
      }
    }
    try {
      const db = drizzle({ client: new Pool() as unknown as pg.Pool });
      expect(await withBusiness(db, aId, (ctx) => visibleIds(ctx.tx))).toEqual([aId]);
    } finally {
      await closePool(real);
    }
  });

  it('names a swallowed query error instead of hiding it behind the setting check', async () => {
    await expect(
      withBusiness(testDb.db, aId, async (ctx) => {
        await ctx.tx.execute(sql`select 1/0`).catch(() => undefined);
      }),
    ).rejects.toThrow(/aborted inside withBusiness/);
  });

  it('rolls back and fails when fn changes the tenant setting', async () => {
    const renamed = `Tampered ${aId}`;
    await expect(
      withBusiness(testDb.db, aId, async (ctx) => {
        await ctx.tx.execute(sql`update businesses set name = ${renamed} where id = ${aId}`);
        await ctx.tx.execute(sql`select set_config('app.business_id', ${bId}, true)`);
      }),
    ).rejects.toThrow(/tenant setting changed/);
    const names = await withBusiness(testDb.db, aId, (ctx) =>
      ctx.tx.select({ name: businesses.name }).from(businesses),
    );
    expect(names).toHaveLength(1);
    expect(names[0]?.name).not.toBe(renamed);
  });
});

describe('updateBusiness()', () => {
  it.each([
    ['status', 'active'],
    ['currency', 'JPY'],
    ['country', 'JP'],
  ])('refuses a patch that changes %s (owned by other flows)', async (field, value) => {
    await expect(
      withBusiness(testDb.db, aId, (ctx) => updateBusiness(ctx, aId, { [field]: value })),
    ).rejects.toThrow(`invalid ${field}`);
  });

  it('stores the canonical time zone name', async () => {
    const updated = await withBusiness(testDb.db, aId, (ctx) =>
      updateBusiness(ctx, aId, { timezone: 'europe/lisbon' }),
    );
    expect(updated?.timezone).toBe('Europe/Lisbon');
  });
});
