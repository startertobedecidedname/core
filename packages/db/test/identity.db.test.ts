// The identity tables (ROADMAP P0-10, migration 0005): accounts, sessions, sign-in methods,
// verifications and passkeys. Global (a person belongs to no business), used through packages/auth
// only, and holding the minimum (GUARDRAILS §3.1): no device data, no provider tokens, no passwords.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { schema } from '../src/index.js';
import { withBusiness } from '../src/tenancy/context.js';
import { addMembership, listMemberships } from '../src/tenancy/memberships.js';
import { createTestBusiness, createTestUser, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();
const IDENTITY = ['users', 'sessions', 'accounts', 'verifications', 'passkeys'] as const;

async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(inject('platformDb').adminUrl);
  url.pathname = `/${testDb.name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** The SQLSTATE of a refused statement, or 'ok'. */
async function state(text: string, values: unknown[] = []): Promise<string> {
  try {
    await testDb.pool().query(text, values);
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'unknown';
  }
}

let user: { id: string; email: string };
beforeAll(async () => {
  user = await createTestUser(testDb.db);
});

describe('identity table privileges', () => {
  it('lets app_user read and write them, never truncate; no other application role at all', async () => {
    const granted = await asAdmin(async (c) => {
      const r = await c.query<{ x: string }>(
        `select r || ':' || t || ':' || p as x
           from unnest(array['app_user', 'app_platform', 'app_marketplace']) as r,
                unnest($1::text[]) as t,
                unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                             'TRIGGER']) as p
          where has_table_privilege(r, 'public.' || t, p)
          order by 1`,
        [IDENTITY],
      );
      return r.rows.map((x) => x.x);
    });
    const expected = IDENTITY.flatMap((t) =>
      ['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((p) => `app_user:${t}:${p}`),
    ).sort();
    expect(granted).toEqual(expected);
  });
});

describe('what the identity tables may hold', () => {
  it('keeps no device data on a session: an IP address or user agent is refused', async () => {
    const insert = (ip: string | null, ua: string | null) =>
      state(
        `insert into sessions (token, user_id, expires_at, ip_address, user_agent)
         values ($1, $2, now() + interval '1 day', $3, $4)`,
        [randomUUID(), user.id, ip, ua],
      );
    expect(await insert('192.0.2.1', null)).toBe('23514');
    expect(await insert(null, 'agent')).toBe('23514');
    expect(await insert(null, null)).toBe('ok');
  });

  it('keeps no provider tokens or passwords on a sign-in method', async () => {
    for (const column of ['access_token', 'refresh_token', 'id_token', 'password']) {
      expect(
        await state(
          `insert into accounts (account_id, provider_id, user_id, ${column})
           values ($1, 'google', $2, 'secret')`,
          [randomUUID(), user.id],
        ),
        column,
      ).toBe('23514');
    }
    expect(
      await state(
        `insert into accounts (account_id, provider_id, user_id) values ($1, 'google', $2)`,
        [randomUUID(), user.id],
      ),
    ).toBe('ok');
  });

  it('stores one lower-case address per account', async () => {
    expect(await state(`insert into users (email) values ('Mixed@example.invalid')`)).toBe('23514');
    expect(await state(`insert into users (email) values ($1)`, [user.email])).toBe('23505');
  });

  it('removes an account with its sessions, sign-in methods and passkeys', async () => {
    const gone = await createTestUser(testDb.db);
    await testDb
      .pool()
      .query(
        `insert into sessions (token, user_id, expires_at) values ($1, $2, now() + interval '1 day')`,
        [randomUUID(), gone.id],
      );
    await testDb
      .pool()
      .query(`insert into accounts (account_id, provider_id, user_id) values ($1, 'apple', $2)`, [
        randomUUID(),
        gone.id,
      ]);
    await testDb.pool().query('delete from users where id = $1', [gone.id]);
    const left = await testDb.pool().query<{ n: string }>(
      `select (select count(*) from sessions where user_id = $1) +
                (select count(*) from accounts where user_id = $1) as n`,
      [gone.id],
    );
    expect(left.rows[0]?.n).toBe('0');
  });
});

describe('memberships and accounts', () => {
  it('takes the roles owner, manager, cashier, kitchen and driver, and no other', () => {
    expect([...schema.businessRole.enumValues]).toEqual([
      'owner',
      'manager',
      'cashier',
      'kitchen',
      'driver',
    ]);
  });

  it('refuses a membership for an account that does not exist', async () => {
    const business = await createTestBusiness(testDb.db);
    await expect(
      withBusiness(testDb.db, business.id, (ctx) =>
        addMembership(ctx, { userId: randomUUID(), role: 'cashier' }),
      ),
    ).rejects.toMatchObject({ cause: { code: '23503' } });
  });

  it('lets one account be a member of several businesses, in a different role in each', async () => {
    const person = await createTestUser(testDb.db);
    const first = await createTestBusiness(testDb.db);
    const second = await createTestBusiness(testDb.db);
    await withBusiness(testDb.db, first.id, (ctx) =>
      addMembership(ctx, { userId: person.id, role: 'owner' }),
    );
    await withBusiness(testDb.db, second.id, (ctx) =>
      addMembership(ctx, { userId: person.id, role: 'driver' }),
    );
    const roles = await Promise.all(
      [first, second].map((b) =>
        withBusiness(testDb.db, b.id, async (ctx) =>
          (await listMemberships(ctx)).filter((m) => m.userId === person.id).map((m) => m.role),
        ),
      ),
    );
    expect(roles).toEqual([['owner'], ['driver']]);
  });

  it('keeps an account with no membership: a customer is an account and nothing more', async () => {
    const customer = await createTestUser(testDb.db);
    const found = await testDb
      .pool()
      .query<{ n: string }>('select count(*) as n from users where id = $1', [customer.id]);
    expect(found.rows[0]?.n).toBe('1');
  });

  it('refuses to remove an account that is still a member of a business', async () => {
    const member = await createTestUser(testDb.db);
    const business = await createTestBusiness(testDb.db);
    await withBusiness(testDb.db, business.id, (ctx) =>
      addMembership(ctx, { userId: member.id, role: 'kitchen' }),
    );
    expect(await state('delete from users where id = $1', [member.id])).toBe('23503');
  });
});
