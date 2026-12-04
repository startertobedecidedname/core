// Tenant isolation by direct SQL as app_user (P0-04 acceptance): business A cannot read or write
// B's rows even when the query names them outright, and a query without context matches nothing.
// Fixtures are made with plain SQL under each business's own context, independent of the
// repository layer (tenancy-isolation.db.test.ts covers that).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestUser, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

/** Runs `text` in a transaction whose tenant context is `businessId`, as `pool`'s role. */
async function asBusiness<R extends pg.QueryResultRow>(
  pool: pg.Pool,
  businessId: string,
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<R>> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.business_id', $1, true)", [businessId]);
    const result = await client.query<R>(text, params);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

const RLS_REFUSED = /new row violates row-level security policy/;

interface Tenant {
  id: string;
  membershipId: string;
}

async function createTenant(name: string): Promise<Tenant> {
  const id = randomUUID();
  await asBusiness(
    testDb.pool(),
    id,
    `insert into businesses (id, name, country, currency, timezone, locale)
     values ($1, $2, 'PT', 'EUR', 'Europe/Lisbon', 'pt-PT')`,
    [id, name],
  );
  const user = await createTestUser(testDb.authDb);
  const m = await asBusiness<{ id: string }>(
    testDb.pool(),
    id,
    `insert into memberships (business_id, user_id, role) values ($1, $2, 'owner') returning id`,
    [id, user.id],
  );
  const membershipId = m.rows[0]?.id;
  if (membershipId === undefined) throw new Error('fixture membership was not created');
  return { id, membershipId };
}

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  a = await createTenant('Fixture A');
  b = await createTenant('Fixture B');
});

/** B's rows as B sees them: the reference for "unchanged". */
async function bSnapshot() {
  const business = await asBusiness(testDb.pool(), b.id, 'select * from businesses');
  const members = await asBusiness(testDb.pool(), b.id, 'select * from memberships order by id');
  return { business: business.rows, members: members.rows };
}

describe('businesses: direct SQL as app_user', () => {
  it('A sees its own business row (positive control)', async () => {
    const r = await asBusiness(testDb.pool(), a.id, 'select id from businesses where id = $1', [
      a.id,
    ]);
    expect(r.rows).toEqual([{ id: a.id }]);
  });

  it("A cannot select B's business row by id", async () => {
    const r = await asBusiness(testDb.pool(), a.id, 'select id from businesses where id = $1', [
      b.id,
    ]);
    expect(r.rows).toEqual([]);
  });

  it('A lists only its own business', async () => {
    const r = await asBusiness<{ id: string }>(testDb.pool(), a.id, 'select id from businesses');
    expect(r.rows.map((row) => row.id)).toEqual([a.id]);
  });

  it("A cannot update B's business row", async () => {
    const before = await bSnapshot();
    const r = await asBusiness(
      testDb.pool(),
      a.id,
      "update businesses set name = 'taken over' where id = $1",
      [b.id],
    );
    expect(r.rowCount).toBe(0);
    expect(await bSnapshot()).toEqual(before);
  });

  it('A cannot create a business under another id', async () => {
    await expect(
      asBusiness(
        testDb.pool(),
        a.id,
        `insert into businesses (id, name, country, currency, timezone, locale)
         values ($1, 'Other', 'PT', 'EUR', 'Europe/Lisbon', 'pt-PT')`,
        [randomUUID()],
      ),
    ).rejects.toThrow(RLS_REFUSED);
  });

  it("A cannot delete B's business row (app_user has no DELETE on businesses)", async () => {
    const before = await bSnapshot();
    await expect(
      asBusiness(testDb.pool(), a.id, 'delete from businesses where id = $1', [b.id]),
    ).rejects.toThrow(/permission denied/);
    expect(await bSnapshot()).toEqual(before);
  });
});

describe('businesses: what a business may change about itself', () => {
  it('A may change its own name, time zone and locale (positive control)', async () => {
    const r = await asBusiness(
      testDb.pool(),
      a.id,
      "update businesses set name = 'Fixture A2', timezone = 'Atlantic/Azores', locale = 'pt' where id = $1",
      [a.id],
    );
    expect(r.rowCount).toBe(1);
  });

  // Status changes (holds, suspensions, activation) and the currency and country belong to the
  // flows that own them (signup, risk review, billing), never to a business editing itself.
  it.each([
    ['status', "status = 'active'"],
    ['currency', "currency = 'JPY'"],
    ['country', "country = 'JP'"],
  ])('A cannot change its own %s', async (_column, assignment) => {
    await expect(
      asBusiness(testDb.pool(), a.id, `update businesses set ${assignment} where id = $1`, [a.id]),
    ).rejects.toThrow(/permission denied/);
  });

  it('a new business cannot be created already active', async () => {
    const id = randomUUID();
    await expect(
      asBusiness(
        testDb.pool(),
        id,
        `insert into businesses (id, name, country, currency, timezone, locale, status)
         values ($1, 'Eager', 'PT', 'EUR', 'Europe/Lisbon', 'pt-PT', 'active')`,
        [id],
      ),
    ).rejects.toThrow(/new businesses start inactive/);
  });
});

describe('memberships: direct SQL as app_user', () => {
  it('A sees its own membership (positive control)', async () => {
    const r = await asBusiness(testDb.pool(), a.id, 'select id from memberships where id = $1', [
      a.membershipId,
    ]);
    expect(r.rows).toEqual([{ id: a.membershipId }]);
  });

  it("A cannot select B's membership by id", async () => {
    const r = await asBusiness(testDb.pool(), a.id, 'select id from memberships where id = $1', [
      b.membershipId,
    ]);
    expect(r.rows).toEqual([]);
  });

  it("A cannot select B's memberships by business_id", async () => {
    const r = await asBusiness(
      testDb.pool(),
      a.id,
      'select id from memberships where business_id = $1',
      [b.id],
    );
    expect(r.rows).toEqual([]);
  });

  it('A lists only its own memberships', async () => {
    const r = await asBusiness<{ business_id: string }>(
      testDb.pool(),
      a.id,
      'select business_id from memberships',
    );
    expect(r.rows.length).toBeGreaterThan(0);
    expect(new Set(r.rows.map((row) => row.business_id))).toEqual(new Set([a.id]));
  });

  it('A cannot insert a membership into B', async () => {
    const before = await bSnapshot();
    await expect(
      asBusiness(
        testDb.pool(),
        a.id,
        `insert into memberships (business_id, user_id, role) values ($1, $2, 'owner')`,
        [b.id, randomUUID()],
      ),
    ).rejects.toThrow(RLS_REFUSED);
    expect(await bSnapshot()).toEqual(before);
  });

  it("A cannot update B's membership", async () => {
    const before = await bSnapshot();
    const r = await asBusiness(
      testDb.pool(),
      a.id,
      "update memberships set role = 'cashier' where id = $1",
      [b.membershipId],
    );
    expect(r.rowCount).toBe(0);
    expect(await bSnapshot()).toEqual(before);
  });

  it('A cannot move its own membership into B (app_user may not update business_id)', async () => {
    const before = await bSnapshot();
    await expect(
      asBusiness(testDb.pool(), a.id, 'update memberships set business_id = $1 where id = $2', [
        b.id,
        a.membershipId,
      ]),
    ).rejects.toThrow(/permission denied/);
    expect(await bSnapshot()).toEqual(before);
  });

  it("the policy's WITH CHECK refuses the move even for a role that may update the column", async () => {
    // app_owner holds every privilege; RLS is forced on it, so only the policy stands in the way.
    const before = await bSnapshot();
    await expect(
      asBusiness(
        testDb.pool('app_owner'),
        a.id,
        'update memberships set business_id = $1 where id = $2',
        [b.id, a.membershipId],
      ),
    ).rejects.toThrow(RLS_REFUSED);
    expect(await bSnapshot()).toEqual(before);
  });

  it("A cannot delete B's membership", async () => {
    const before = await bSnapshot();
    const r = await asBusiness(testDb.pool(), a.id, 'delete from memberships where id = $1', [
      b.membershipId,
    ]);
    expect(r.rowCount).toBe(0);
    expect(await bSnapshot()).toEqual(before);
  });

  it('A cannot truncate memberships (TRUNCATE ignores RLS, so it is not granted)', async () => {
    const before = await bSnapshot();
    await expect(asBusiness(testDb.pool(), a.id, 'truncate memberships')).rejects.toThrow(
      /permission denied/,
    );
    expect(await bSnapshot()).toEqual(before);
  });
});

describe('no tenant context', () => {
  /**
   * A brand-new connection (not from a pool) that has never set the tenant setting: it reads as
   * NULL, which is checked first, so the "never set" case is really the one tested.
   */
  async function withoutContext<R extends pg.QueryResultRow>(pool: pg.Pool, text: string) {
    const client = new pg.Client({ connectionString: pool.options.connectionString });
    await client.connect();
    try {
      const setting = await client.query<{ s: string | null }>(
        "select current_setting('app.business_id', true) as s",
      );
      expect(setting.rows[0]?.s).toBeNull();
      return await client.query<R>(text);
    } finally {
      await client.end();
    }
  }

  it.each(['businesses', 'memberships'])(
    'a query on %s without context returns zero rows, not everything',
    async (table) => {
      const r = await withoutContext(testDb.pool(), `select * from ${table}`);
      expect(r.rows).toEqual([]);
    },
  );

  it('returns zero rows on a connection whose earlier transaction had a context', async () => {
    // set_config(..., true) ends with the transaction; the setting then reads as '' (not unset).
    const client = await testDb.pool().connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.business_id', $1, true)", [a.id]);
      const inside = await client.query('select id from businesses');
      await client.query('commit');
      expect(inside.rows).toEqual([{ id: a.id }]);

      const after = await client.query<{ setting: string | null }>(
        "select current_setting('app.business_id', true) as setting",
      );
      expect(after.rows[0]?.setting).toBe('');
      expect((await client.query('select * from businesses')).rows).toEqual([]);
      expect((await client.query('select * from memberships')).rows).toEqual([]);
    } finally {
      client.release();
    }
  });

  it('refuses an insert without context', async () => {
    await expect(
      withoutContext(
        testDb.pool(),
        `insert into businesses (id, name, country, currency, timezone, locale)
         values ('${randomUUID()}', 'No context', 'PT', 'EUR', 'Europe/Lisbon', 'pt-PT')`,
      ),
    ).rejects.toThrow(RLS_REFUSED);
  });

  it('applies RLS to the table owner too (FORCE ROW LEVEL SECURITY)', async () => {
    const owner = testDb.pool('app_owner');
    expect((await withoutContext(owner, 'select * from businesses')).rows).toEqual([]);
    expect((await withoutContext(owner, 'select * from memberships')).rows).toEqual([]);
    const r = await asBusiness(owner, a.id, 'select id from businesses');
    expect(r.rows).toEqual([{ id: a.id }]);
  });
});
