// The identity tables (ROADMAP P0-10, migration 0006): accounts, sessions, sign-in methods,
// verifications and passkeys. Global (a person belongs to no business), reachable only as app_auth
// (packages/auth), and holding the minimum (GUARDRAILS §3.1): no device data, no provider tokens, no
// passwords, no profile image.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { schema } from '../src/index.js';
import type { DbRole } from '../src/roles.js';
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

/** The SQLSTATE of a refused statement, or 'ok'. Runs as app_auth unless told otherwise. */
async function state(
  text: string,
  values: unknown[] = [],
  role: DbRole = 'app_auth',
): Promise<string> {
  try {
    await testDb.pool(role).query(text, values);
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'unknown';
  }
}

let user: { id: string; email: string };
beforeAll(async () => {
  user = await createTestUser(testDb.authDb);
});

describe('identity table privileges', () => {
  it('lets app_auth read and write them, never truncate; no other application role at all', async () => {
    const granted = await asAdmin(async (c) => {
      // Table and column privileges both: a column grant is invisible to has_table_privilege.
      const r = await c.query<{ x: string }>(
        `select r || ':' || t || ':' || p as x
           from unnest(array['app_user', 'app_platform', 'app_marketplace', 'app_auth']) as r,
                unnest($1::text[]) as t,
                unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                             'TRIGGER']) as p
          where has_table_privilege(r, 'public.' || t, p)
             or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                 and has_any_column_privilege(r, 'public.' || t, p))
          order by 1`,
        [IDENTITY],
      );
      return r.rows.map((x) => x.x);
    });
    const expected = IDENTITY.flatMap((t) =>
      ['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map((p) => `app_auth:${t}:${p}`),
    ).sort();
    expect(granted).toEqual(expected);
  });

  it('forces row-level security on them, with one policy for app_auth: a mistaken grant shows nothing', async () => {
    const tables = await asAdmin(async (c) => {
      const r = await c.query<{ t: string; rls: boolean; force: boolean; policies: string[] }>(
        `select c.relname as t, c.relrowsecurity as rls, c.relforcerowsecurity as force,
                coalesce(array_agg(p.polname || ':' || pg_get_userbyid(r.r)::text
                                   order by p.polname) filter (where p.polname is not null),
                         '{}') as policies
           from pg_class c
           left join pg_policy p on p.polrelid = c.oid
           left join lateral unnest(p.polroles) as r(r) on true
          where c.oid = any(array(select ('public.' || t)::regclass from unnest($1::text[]) as t))
          group by c.relname, c.relrowsecurity, c.relforcerowsecurity order by c.relname`,
        [IDENTITY],
      );
      return r.rows;
    });
    expect(tables).toEqual(
      [...IDENTITY].sort().map((t) => ({
        t,
        rls: true,
        force: true,
        policies: [`${t}_app_auth:app_auth`],
      })),
    );
    // A grant made by mistake (or by infrastructure) still shows another role no account.
    const seen = await asAdmin(async (c) => {
      await c.query('begin');
      try {
        await c.query('grant select on users to app_user');
        await c.query('set local role app_user');
        const r = await c.query<{ n: number }>('select count(*)::int as n from users');
        return r.rows[0]?.n;
      } finally {
        await c.query('rollback');
      }
    });
    expect(seen).toBe(0);
  });

  it('lets app_auth never change a row id or the account a row belongs to', async () => {
    const columns = await asAdmin(async (c) => {
      const r = await c.query<{ x: string }>(
        `select a.attrelid::regclass::text || '.' || a.attname as x
           from pg_attribute a
          where a.attrelid = any(array(select ('public.' || t)::regclass from unnest($1::text[]) as t))
            and a.attnum > 0 and not a.attisdropped and a.attname in ('id', 'user_id')
            and has_column_privilege('app_auth', a.attrelid, a.attnum, 'UPDATE')`,
        [IDENTITY],
      );
      return r.rows.map((x) => x.x);
    });
    expect(columns).toEqual([]);
    expect(await state('update users set id = gen_random_uuid() where id = $1', [user.id])).toBe(
      '42501',
    );
    expect(await state('update users set name = $2 where id = $1', [user.id, 'Fixture'])).toBe(
      'ok',
    );
  });

  it('keeps a business request (app_user) from reading or changing any account', async () => {
    const business = await createTestBusiness(testDb.db);
    const victim = `'${user.id}'`;
    const attempts = [
      `select email from users where id = ${victim}`,
      `select token from sessions where user_id = ${victim}`,
      'select value from verifications limit 1',
      `update users set email = 'taken@example.invalid' where id = ${victim}`,
      `insert into accounts (account_id, provider_id, user_id) values ('x', 'google', ${victim})`,
      `insert into sessions (token, user_id, expires_at) values ('x', ${victim}, now())`,
      `delete from passkeys where user_id = ${victim}`,
    ];
    for (const text of attempts) {
      // Inside a business's own context, as a route would run.
      const code = await withBusiness(testDb.db, business.id, async (ctx) => {
        await ctx.tx.execute(sql.raw('savepoint probe'));
        try {
          await ctx.tx.execute(sql.raw(text));
          return 'ok';
        } catch (e) {
          const err = e as { code?: string; cause?: { code?: string } };
          return err.code ?? err.cause?.code ?? 'unknown';
        } finally {
          await ctx.tx.execute(sql.raw('rollback to savepoint probe'));
        }
      });
      expect(code, text).toBe('42501');
    }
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

  it('stores one address per account, in one form: trimmed, NFC, lower-case', async () => {
    const insert = (email: string) => state('insert into users (email) values ($1)', [email]);
    const refused = [
      'Mixed@example.invalid',
      ' padded@example.invalid',
      'padded@example.invalid ',
      // e + combining acute (NFD); the NFC form is the single code point.
      'jose\u0301@example.invalid',
      '',
      'no-at-sign.example.invalid',
      'two@at@example.invalid',
      'in side@example.invalid',
      `${'a'.repeat(309)}@example.invalid`,
      // A capital outside ASCII: lower-case is judged by Unicode, whatever the database's collation.
      'JOS\u00c9@example.invalid',
      'jos\u00c9@example.invalid',
    ];
    for (const email of refused) expect(await insert(email), JSON.stringify(email)).toBe('23514');
    expect(await insert(user.email)).toBe('23505');
    expect(await insert('jos\u00e9@example.invalid')).toBe('ok');
    expect(await insert(`${'a'.repeat(304)}@example.invalid`)).toBe('ok');
  });

  it('keeps a name of at most 200 characters and no profile image', async () => {
    const insert = (name: string, image: string | null) =>
      state('insert into users (email, name, image) values ($1, $2, $3)', [
        `u-${randomUUID()}@example.invalid`,
        name,
        image,
      ]);
    expect(await insert('x'.repeat(201), null)).toBe('23514');
    expect(await insert('x', 'https://example.invalid/me.png')).toBe('23514');
    expect(await insert('x'.repeat(200), null)).toBe('ok');
  });

  it('signs one provider identity in to one account only', async () => {
    const other = await createTestUser(testDb.authDb);
    const sub = randomUUID();
    const link = (userId: string) =>
      state(`insert into accounts (account_id, provider_id, user_id) values ($1, 'apple', $2)`, [
        sub,
        userId,
      ]);
    expect(await link(user.id)).toBe('ok');
    expect(await link(other.id)).toBe('23505');
  });

  it('keeps a passkey counter of zero or more and its creation time', async () => {
    const insert = (counter: number, createdAt: string | null) =>
      state(
        `insert into passkeys (public_key, user_id, credential_id, counter, device_type, backed_up,
                               created_at)
         values ('key', $1, $2, $3, 'singleDevice', false, coalesce($4::timestamptz, now()))`,
        [user.id, randomUUID(), counter, createdAt],
      );
    expect(await insert(-1, null)).toBe('23514');
    expect(await insert(0, null)).toBe('ok');
    // WebAuthn's signature counter is an unsigned 32-bit number.
    expect(await insert(2 ** 31, null)).toBe('ok');
    expect(await insert(2 ** 32 - 1, null)).toBe('ok');
    expect(await insert(2 ** 32, null)).toBe('23514');
    expect(
      await state(
        `insert into passkeys (public_key, user_id, credential_id, counter, device_type, backed_up,
                               created_at)
         values ('key', $1, $2, 0, 'singleDevice', false, null)`,
        [user.id, randomUUID()],
      ),
    ).toBe('23502');
  });

  it('removes an account with its sessions, sign-in methods and passkeys', async () => {
    const gone = await createTestUser(testDb.authDb);
    const auth = testDb.pool('app_auth');
    await auth.query(
      `insert into sessions (token, user_id, expires_at) values ($1, $2, now() + interval '1 day')`,
      [randomUUID(), gone.id],
    );
    await auth.query(
      `insert into accounts (account_id, provider_id, user_id) values ($1, 'apple', $2)`,
      [randomUUID(), gone.id],
    );
    await auth.query(
      `insert into passkeys (public_key, user_id, credential_id, counter, device_type, backed_up)
       values ('key', $1, $2, 0, 'singleDevice', false)`,
      [gone.id, randomUUID()],
    );
    const count = async () =>
      (
        await auth.query<{ s: string; a: string; p: string }>(
          `select (select count(*) from sessions where user_id = $1)::text as s,
                  (select count(*) from accounts where user_id = $1)::text as a,
                  (select count(*) from passkeys where user_id = $1)::text as p`,
          [gone.id],
        )
      ).rows[0];
    expect(await count()).toEqual({ s: '1', a: '1', p: '1' });
    await auth.query('delete from users where id = $1', [gone.id]);
    expect(await count()).toEqual({ s: '0', a: '0', p: '0' });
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
    const person = await createTestUser(testDb.authDb);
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

  it('needs no membership for an account: a customer is an account and nothing more', async () => {
    const customer = await createTestUser(testDb.authDb);
    const found = await asAdmin(
      async (c) =>
        (
          await c.query<{ accounts: string; memberships: string }>(
            `select (select count(*) from users where id = $1)::text as accounts,
                  (select count(*) from memberships where user_id = $1)::text as memberships`,
            [customer.id],
          )
        ).rows[0],
    );
    expect(found).toEqual({ accounts: '1', memberships: '0' });
  });

  it('refuses to remove an account that is still a member of a business', async () => {
    const member = await createTestUser(testDb.authDb);
    const business = await createTestBusiness(testDb.db);
    await withBusiness(testDb.db, business.id, (ctx) =>
      addMembership(ctx, { userId: member.id, role: 'kitchen' }),
    );
    expect(await state('delete from users where id = $1', [member.id])).toBe('23503');
  });
});
