// The append-only audit log (ROADMAP P0-11, GUARDRAILS §4): hash-chained per business, written only
// through audit(), never updated or deleted by any application role, and verifiable.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { pgJsonObject, pgJsonString } from '../src/audit/chain.js';
import {
  audit,
  listAuditLog,
  META_KEYS,
  verifyAuditChain,
  type AuditEntry,
} from '../src/audit/index.js';
import { withBusiness } from '../src/tenancy/context.js';
import { createTestBusiness, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

const actor = { type: 'user', id: randomUUID() } as const;
const entry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  actor,
  action: 'business.update',
  subject: { type: 'business', id: randomUUID() },
  meta: { field: 'name' },
  ...overrides,
});

const write = (businessId: string, e: AuditEntry = entry()) =>
  withBusiness(testDb.db, businessId, (ctx) => audit(ctx, e));
const list = (businessId: string) =>
  withBusiness(testDb.db, businessId, (ctx) => listAuditLog(ctx));
const verify = (businessId: string) =>
  withBusiness(testDb.db, businessId, (ctx) => verifyAuditChain(ctx));

/** Runs SQL as the superuser on this file's database (to tamper as an attacker with full access). */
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

/** Changes rows with triggers off (session_replication_role = replica), as a superuser could. */
const tamper = (statements: string | string[], params: unknown[] = []) =>
  asAdmin(async (c) => {
    await c.query('begin');
    await c.query('set local session_replication_role = replica');
    for (const statement of [statements].flat()) await c.query(statement, params);
    await c.query('commit');
  });

/** The SQLSTATE of a database error, looking through Drizzle's wrapper. */
function sqlState(e: unknown): string | undefined {
  for (let x: unknown = e; x instanceof Error; x = x.cause) {
    if ('code' in x && typeof x.code === 'string') return x.code;
  }
  return undefined;
}

/**
 * Resolves once `client`'s backend is waiting on a lock (pg_stat_activity), so a race is observed
 * by the database's own state, not by sleeping on the wall clock. Fails after 200 checks.
 */
async function waitUntilBlocked(pid: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await asAdmin((c) =>
      c.query<{ w: string | null }>(
        'select wait_event_type as w from pg_stat_activity where pid = $1',
        [pid],
      ),
    );
    if (rows[0]?.w === 'Lock') return;
  }
  throw new Error(`backend ${String(pid)} never waited on a lock`);
}

/** A raw insert as app_user under `businessId`: the SQLSTATE it fails with, or 'ok'. */
async function rawInsert(businessId: string, columns: Record<string, string | null>) {
  const names = Object.keys(columns);
  const values = names.map((n) => (columns[n] === null ? 'null' : `'${String(columns[n])}'`));
  return withBusiness(testDb.db, businessId, (ctx) =>
    ctx.tx.execute(
      sql.raw(`insert into audit_logs (business_id, ${names.join(', ')})
               values ('${businessId}', ${values.join(', ')})`),
    ),
  ).then(
    () => 'ok',
    (e: unknown) => sqlState(e) ?? 'unknown',
  );
}

const base = {
  actor_type: 'system',
  actor_id: null,
  action: 'x.raw',
  subject_type: 'business',
  subject_id: 'x',
  meta: '{}',
} as const;

async function freshBusiness(): Promise<string> {
  return (await createTestBusiness(testDb.db)).id;
}

let a: string;
let b: string;
beforeAll(async () => {
  a = await freshBusiness();
  b = await freshBusiness();
});

describe('audit()', () => {
  it('records who did what, to what, and when, numbered per business', async () => {
    const id = await freshBusiness();
    const first = await write(id, entry({ action: 'membership.add' }));
    const second = await write(id);
    expect(first).toMatchObject({
      businessId: id,
      seq: 1,
      actorType: 'user',
      actorId: actor.id,
      action: 'membership.add',
      subjectType: 'business',
      meta: { field: 'name' },
    });
    expect(first.at).toBeInstanceOf(Date);
    expect(second.seq).toBe(2);
  });

  it('chains each row to the one before it', async () => {
    const id = await freshBusiness();
    const first = await write(id);
    const second = await write(id);
    expect(first.prevHash).toBe('');
    expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(second.prevHash).toBe(first.hash);
    expect(second.hash).not.toBe(first.hash);
  });

  it('keeps a separate chain for each business', async () => {
    const x = await freshBusiness();
    const y = await freshBusiness();
    await write(x);
    await write(x);
    expect((await write(y)).seq).toBe(1);
  });

  it('numbers concurrent writes for one business without a gap or a clash', async () => {
    const id = await freshBusiness();
    const rows = await Promise.all(Array.from({ length: 8 }, () => write(id)));
    expect(rows.map((r) => r.seq).sort((p, q) => p - q)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await verify(id)).toEqual({ ok: true, rows: 8 });
  });

  it('writes nothing when the transaction rolls back, and leaves no gap', async () => {
    const id = await freshBusiness();
    await expect(
      withBusiness(testDb.db, id, async (ctx) => {
        await audit(ctx, entry());
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect(await list(id)).toEqual([]);
    expect((await write(id)).seq).toBe(1);
  });

  it('ignores a seq, time or hash supplied in the insert: the database computes them', async () => {
    const id = await freshBusiness();
    await write(id);
    const forged = await withBusiness(testDb.db, id, async (ctx) => {
      const r = await ctx.tx.execute<{ seq: string; hash: string; at: string }>(
        sql.raw(`insert into audit_logs (business_id, seq, at, actor_type, action, subject_type, subject_id,
                                 meta, prev_hash, hash)
         values ('${id}', 99, '2000-01-01', 'system', 'x.forged', 'business', 'x', '{}',
                 '${'0'.repeat(64)}', '${'f'.repeat(64)}')
         returning seq, hash, at`),
      );
      return r.rows[0];
    });
    expect(Number(forged?.seq)).toBe(2);
    expect(forged?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(String(forged?.at)).getUTCFullYear()).toBeGreaterThan(2000);
    expect(await verify(id)).toEqual({ ok: true, rows: 2 });
  });

  it.each([
    ['an action that is not dotted lower-case', { action: 'Delete Everything' }],
    ['an empty subject type', { subject: { type: '', id: 'x' } }],
    ['meta that is not a plain object', { meta: [1, 2] as unknown as AuditEntry['meta'] }],
    ['a meta reference over 128 characters', { meta: { reference: 'x'.repeat(129) } }],
    ['an actor id that is not a UUID', { actor: { type: 'user', id: 'someone' } as const }],
  ])('refuses %s', async (_label, overrides) => {
    const id = await freshBusiness();
    await expect(write(id, entry(overrides as Partial<AuditEntry>))).rejects.toThrow(TypeError);
    expect(await list(id)).toEqual([]);
  });
});

describe('the database keeps the log append-only', () => {
  it('refuses UPDATE, DELETE and TRUNCATE by app_user (no grant)', async () => {
    await write(a);
    for (const statement of [
      `update audit_logs set action = 'x.changed'`,
      'delete from audit_logs',
      'truncate audit_logs',
    ]) {
      await expect(
        withBusiness(testDb.db, a, (ctx) => ctx.tx.execute(sql.raw(statement))),
        statement,
      ).rejects.toThrow();
      const error = await withBusiness(testDb.db, a, (ctx) => ctx.tx.execute(sql.raw(statement)))
        .then(() => undefined)
        .catch((e: unknown) => e as Error & { cause?: { code?: string; message?: string } });
      // Refused by the missing grant (insufficient_privilege), before the trigger is reached.
      expect(error?.cause?.code, statement).toBe('42501');
      expect(error?.cause?.message, statement).toMatch(/permission denied/);
    }
  });

  it('refuses UPDATE, DELETE and TRUNCATE by app_owner: the trigger rejects them', async () => {
    await write(a);
    const owner = testDb.pool('app_owner');
    for (const statement of [
      `update audit_logs set action = 'x.changed'`,
      'delete from audit_logs',
      'truncate audit_logs',
    ]) {
      await expect(owner.query(statement), statement).rejects.toThrow(/audit_logs is append-only/);
    }
  });

  it('refuses to delete a business that has entries: its evidence cannot vanish with it', async () => {
    const id = await freshBusiness();
    await write(id);
    const owner = await testDb.pool('app_owner').connect();
    try {
      await owner.query('begin');
      await owner.query(`select set_config('app.business_id', $1, true)`, [id]);
      // Refused by the foreign key itself (no cascade). A cascade would be refused too, by the
      // append-only trigger, but the key must not even try.
      await expect(owner.query('delete from businesses where id = $1', [id])).rejects.toMatchObject(
        {
          code: '23503', // foreign_key_violation
        },
      );
    } finally {
      await owner.query('rollback');
      owner.release();
    }
  });
});

describe('isolation', () => {
  it("never shows one business another's entries", async () => {
    await write(a);
    await write(b);
    expect((await list(a)).every((e) => e.businessId === a)).toBe(true);
    expect((await list(b)).every((e) => e.businessId === b)).toBe(true);
  });

  it('refuses an entry for another business, even in raw SQL', async () => {
    // Refused by row-level security. The first policy to refuse it is audit_chain_heads' (the
    // trigger touches the other business's head first); audit_logs' own policy body is checked by
    // the tenancy coverage test.
    await expect(
      withBusiness(testDb.db, a, (ctx) =>
        ctx.tx.execute(
          sql.raw(`insert into audit_logs (business_id, actor_type, action, subject_type, subject_id)
           values ('${b}', 'system', 'x.cross', 'business', 'x')`),
        ),
      ),
    ).rejects.toSatisfy((e: unknown) => sqlState(e) === '42501');
  });
});

describe('verifyAuditChain()', () => {
  async function chainOf(n: number): Promise<string> {
    const id = await freshBusiness();
    for (let i = 0; i < n; i++) await write(id, entry({ meta: { count: i } }));
    return id;
  }

  it('accepts an intact chain, and an empty one', async () => {
    expect(await verify(await chainOf(3))).toEqual({ ok: true, rows: 3 });
    expect(await verify(await freshBusiness())).toEqual({ ok: true, rows: 0 });
  });

  it('detects a row whose content was changed', async () => {
    const id = await chainOf(3);
    await tamper(
      `update audit_logs set meta = '{"count": 99}' where business_id = $1 and seq = 2`,
      [id],
    );
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 2, reason: 'hash' });
  });

  it('detects a changed actor or time, not just meta', async () => {
    const id = await chainOf(2);
    await tamper(`update audit_logs set actor_id = $2 where business_id = $1 and seq = 1`, [
      id,
      randomUUID(),
    ]);
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 1, reason: 'hash' });

    const other = await chainOf(2);
    await tamper(
      `update audit_logs set at = at - interval '1 day' where business_id = $1 and seq = 2`,
      [other],
    );
    expect(await verify(other)).toMatchObject({ ok: false, brokenAt: 2, reason: 'hash' });
  });

  it('detects a deleted row', async () => {
    const id = await chainOf(4);
    await tamper('delete from audit_logs where business_id = $1 and seq = 2', [id]);
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 2, reason: 'gap' });
  });

  it('detects a deleted last row only by count, so it reports the head it was given', async () => {
    const id = await chainOf(3);
    const head = { seq: 3, hash: (await list(id))[2]?.hash ?? '' };
    await tamper('delete from audit_logs where business_id = $1 and seq = 3', [id]);
    // Truncating the end of a chain leaves a valid shorter chain: callers that keep the last
    // known head (seq and hash) compare it, as this does.
    expect(await withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, head))).toEqual({
      ok: false,
      rows: 2,
      brokenAt: 3,
      reason: 'missing',
    });
  });

  it('detects a row whose hash was recomputed to hide a change: the next link breaks', async () => {
    const id = await chainOf(3);
    await tamper(
      `update audit_logs set meta = '{"count": 99}',
         hash = audit_log_digest(prev_hash, business_id, seq, at, actor_type, actor_id, action,
                                 subject_type, subject_id, '{"count": 99}')
       where business_id = $1 and seq = 2`,
      [id],
    );
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 3, reason: 'link' });
  });

  it('detects a row moved to another place in the chain', async () => {
    const id = await chainOf(3);
    await tamper(
      [
        'update audit_logs set seq = 100 where business_id = $1 and seq = 1',
        'update audit_logs set seq = 1 where business_id = $1 and seq = 2',
        'update audit_logs set seq = 2 where business_id = $1 and seq = 100',
      ],
      [id],
    );
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 1 });
  });
});

describe('what an entry may hold (personal data never enters the log: it can never be erased)', () => {
  it('takes an opaque id as the subject, never free text such as an email address', async () => {
    const id = await freshBusiness();
    await expect(
      write(id, entry({ subject: { type: 'customer', id: 'jane.doe@example.invalid' } })),
    ).rejects.toThrow(TypeError);
    expect(await rawInsert(id, { ...base, subject_id: 'jane.doe@example.invalid' })).toBe('23514');
    expect(await rawInsert(id, { ...base, subject_id: 'a b' })).toBe('23514');
    expect(await rawInsert(id, { ...base, subject_id: 'ord_01H8X-2' })).toBe('ok');
  });

  it('takes meta as a flat object of short codes, ids, integers and booleans', async () => {
    const id = await freshBusiness();
    // Registered keys with values of the wrong shape, which the database refuses too.
    for (const meta of [
      { field: { name: 'x' } },
      { field: ['name'] },
      { reference: 'person@example.invalid' },
      { reason: 'two words' },
      { count: 1.5 },
      { count: 1234567890123456 },
      { ['Bad-Key']: 'x' },
    ]) {
      const bad = meta as unknown as AuditEntry['meta'];
      await expect(write(id, entry({ meta: bad })), JSON.stringify(meta)).rejects.toThrow(
        TypeError,
      );
      expect(
        await rawInsert(id, { ...base, meta: JSON.stringify(meta) }),
        JSON.stringify(meta),
      ).toBe('23514');
    }
    const ok = { field: 'name', count: 1250, enabled: true, reference: 'pi_3N:x.y', role: 'owner' };
    expect((await write(id, entry({ meta: ok }))).meta).toEqual(ok);
    expect(await rawInsert(id, { ...base, meta: JSON.stringify(ok) })).toBe('ok');
  });

  it('ties the actor id to the actor type, and caps the action length, in the database too', async () => {
    const id = await freshBusiness();
    expect(await rawInsert(id, { ...base, actor_id: randomUUID() })).toBe('23514');
    expect(await rawInsert(id, { ...base, actor_type: 'user' })).toBe('23514');
    const long = `x.${'a'.repeat(127)}`;
    await expect(write(id, entry({ action: long }))).rejects.toThrow(TypeError);
    expect(await rawInsert(id, { ...base, action: long })).toBe('23514');
  });

  it('never stores a seq below 1, even with the triggers off', async () => {
    const id = await freshBusiness();
    await expect(
      tamper(
        `insert into audit_logs (business_id, seq, actor_type, action, subject_type, subject_id,
                                 hash)
         values ($1, 0, 'system', 'x.hidden', 'business', 'x', $2)`,
        [id, 'a'.repeat(64)],
      ),
    ).rejects.toSatisfy((e: unknown) => sqlState(e) === '23514');
  });
});

describe('the hash covers every recorded column', () => {
  it('changes when any one input changes', async () => {
    const args = [
      `''`,
      `'${randomUUID()}'::uuid`,
      '1::bigint',
      `'2026-01-01T00:00:00Z'::timestamptz`,
      `'user'::audit_actor_type`,
      `'${randomUUID()}'::uuid`,
      `'a.b'`,
      `'business'`,
      `'x'`,
      `'{}'::jsonb`,
    ];
    const variants = [
      `'${'0'.repeat(64)}'`,
      `'${randomUUID()}'::uuid`,
      '2::bigint',
      `'2026-01-01T00:00:00.000001Z'::timestamptz`,
      `'platform'::audit_actor_type`,
      `'${randomUUID()}'::uuid`,
      `'a.c'`,
      `'membership'`,
      `'y'`,
      `'{"k": 1}'::jsonb`,
    ];
    const digest = (xs: string[]) => `audit_log_digest(${xs.join(', ')})`;
    const selects = [digest(args)].concat(
      variants.map((v, i) => digest(args.map((x, j) => (j === i ? v : x)))),
    );
    const row = await asAdmin(async (c) => {
      const r = await c.query<Record<string, string>>(
        `select ${selects.map((d, i) => `${d} as d${String(i)}`).join(', ')}`,
      );
      return r.rows[0] ?? {};
    });
    expect(new Set(Object.values(row)).size).toBe(selects.length);
  });
});

describe('verifyAuditChain() against a stronger attacker', () => {
  it('reads past its first page: a change at row 1003 is found', async () => {
    const id = await freshBusiness();
    await withBusiness(testDb.db, id, (ctx) =>
      ctx.tx.execute(
        sql.raw(`insert into audit_logs (business_id, actor_type, action, subject_type, subject_id)
                 select '${id}', 'system', 'x.bulk', 'business', 'x' from generate_series(1, 1005)`),
      ),
    );
    expect(await verify(id)).toEqual({ ok: true, rows: 1005 });
    await tamper(`update audit_logs set subject_id = 'y' where business_id = $1 and seq = 1003`, [
      id,
    ]);
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 1003, reason: 'hash' });
  });

  it('catches a fully recomputed chain when given the head recorded earlier (seq and hash)', async () => {
    const id = await freshBusiness();
    for (let i = 0; i < 3; i++) await write(id, entry({ meta: { count: i } }));
    const head = { seq: 3, hash: (await list(id))[2]?.hash ?? '' };
    // Change row 2, then recompute every hash from there on, as the table owner could.
    await tamper(
      `update audit_logs set meta = '{"count": 99}' where business_id = $1 and seq = 2`,
      [id],
    );
    await tamper(`
      do $do$ declare r record; prev text; begin
        select hash into prev from audit_logs where business_id = '${id}' and seq = 1;
        for r in select id from audit_logs where business_id = '${id}' and seq >= 2 order by seq loop
          update audit_logs set prev_hash = prev,
            hash = audit_log_digest(prev, business_id, seq, at, actor_type, actor_id, action,
                                    subject_type, subject_id, meta)
           where id = r.id returning hash into prev;
        end loop;
      end $do$`);
    expect(await verify(id)).toEqual({ ok: true, rows: 3 });
    expect(await withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, head))).toMatchObject({
      ok: false,
      brokenAt: 3,
      reason: 'anchor',
    });
  });
});

describe('concurrent writers for one business', () => {
  /** A raw app_user session inside a transaction for `businessId`, at `isolation`. */
  async function session(businessId: string, isolation = 'read committed') {
    const client = await testDb.pool().connect();
    const pid = (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]
      ?.pid;
    await client.query(`begin isolation level ${isolation}`);
    await client.query(`select set_config('app.business_id', $1, true)`, [businessId]);
    const insert = () =>
      client.query<{ seq: string }>(
        `insert into audit_logs (business_id, actor_type, action, subject_type, subject_id)
         values ($1, 'system', 'x.race', 'business', 'x') returning seq`,
        [businessId],
      );
    return { client, insert, pid: pid ?? -1 };
  }

  it('takes turns: the second waits for the first to commit, then follows it', async () => {
    const id = await freshBusiness();
    await write(id);
    const one = await session(id);
    const two = await session(id);
    try {
      expect((await one.insert()).rows[0]?.seq).toBe('2');
      let settled = false;
      const second = two.insert().then((r) => {
        settled = true;
        return r;
      });
      await waitUntilBlocked(two.pid);
      expect(settled).toBe(false); // parked behind the first writer
      await one.client.query('commit');
      expect((await second).rows[0]?.seq).toBe('3');
      await two.client.query('commit');
    } finally {
      one.client.release();
      two.client.release();
    }
    expect(await verify(id)).toEqual({ ok: true, rows: 3 });
  });

  it.each(['repeatable read', 'serializable'])(
    'under %s, a writer whose snapshot missed the head gets a retryable 40001, never a fork',
    async (isolation) => {
      const id = await freshBusiness();
      await write(id);
      const late = await session(id, isolation);
      try {
        await late.client.query('select 1 from businesses limit 1'); // takes the snapshot
        await write(id); // commits seq 2 after that snapshot
        const failure = await late.insert().then(
          () => 'inserted',
          (e: unknown) => sqlState(e),
        );
        expect(failure).toBe('40001');
        await late.client.query('rollback');
      } finally {
        late.client.release();
      }
      expect(await verify(id)).toEqual({ ok: true, rows: 2 });
    },
  );
});

describe('second review round', () => {
  it('ignores a client-chosen id, so INSERT ... ON CONFLICT DO NOTHING cannot leave a gap', async () => {
    const id = await freshBusiness();
    const fixed = randomUUID();
    const insert = (onConflict: string) =>
      withBusiness(testDb.db, id, (ctx) =>
        ctx.tx.execute(
          sql.raw(`insert into audit_logs (id, business_id, actor_type, action, subject_type,
                                           subject_id)
                   values ('${fixed}', '${id}', 'system', 'x.retry', 'business', 'x') ${onConflict}`),
        ),
      );
    await insert('');
    await insert('on conflict do nothing');
    await write(id);
    expect((await list(id)).map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(await verify(id)).toEqual({ ok: true, rows: 3 });
  });

  it('does not trust the database digest function: an owner who replaces it is caught (schema)', async () => {
    const id = await freshBusiness();
    await write(id, entry({ meta: { count: 1 } }));
    await write(id, entry({ meta: { count: 2 } }));
    const head = { seq: 2, hash: (await list(id))[1]?.hash ?? '' };
    const owner = await testDb.pool('app_owner').connect();
    const original = (
      await owner.query<{ def: string }>(
        `select pg_get_functiondef('audit_log_digest'::regproc) as def`,
      )
    ).rows[0]?.def;
    try {
      await owner.query('begin');
      await owner.query(`select set_config('app.business_id', $1, true)`, [id]);
      await owner.query(`alter table audit_logs disable trigger audit_logs_no_update_or_delete`);
      await owner.query(`update audit_logs set meta = '{"count": 99}' where seq = 1`);
      await owner.query(`alter table audit_logs enable trigger audit_logs_no_update_or_delete`);
      // The replacement vouches for every stored row by returning its stored hash.
      await owner.query(`create or replace function audit_log_digest(
          p_prev_hash text, p_business_id uuid, p_seq bigint, p_at timestamptz,
          p_actor_type audit_actor_type, p_actor_id uuid, p_action text, p_subject_type text,
          p_subject_id text, p_meta jsonb) returns text language sql stable as $f$
        select hash from public.audit_logs where business_id = p_business_id and seq = p_seq
      $f$`);
      await owner.query('commit');
      // The replaced function's fingerprint no longer matches the catalog facts.
      expect(await verify(id)).toMatchObject({ ok: false, reason: 'schema' });
      expect(await withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, head))).toMatchObject(
        { ok: false, reason: 'schema' },
      );
    } finally {
      if (original) await owner.query(original);
      owner.release();
    }
    // With the function as built again, the edited row itself is caught: the hashes are recomputed
    // in the application, never by the function.
    expect(await verify(id)).toMatchObject({ ok: false, brokenAt: 1, reason: 'hash' });
  });

  it('recomputes the same hash as the database on edge rows', async () => {
    const id = await freshBusiness();
    const edges: AuditEntry[] = [
      { actor: { type: 'system' }, action: 'x.edge', subject: { type: 'business', id } },
      entry({ meta: {} }),
      entry({ meta: { enabled: true } }),
      entry({ meta: { enabled: false, count: 0 } }),
      entry({ meta: { count: -999999999999999 } }),
      entry({ meta: { count: 999999999999999 } }),
      entry({ meta: { reference: 'x'.repeat(128) } }),
      entry({ meta: { reference: 'a.b:c-d_e' } }),
      // Keys of several lengths, given out of order: jsonb sorts them by length, then bytewise.
      entry({
        meta: {
          previous_role: 'cashier',
          role: 'manager',
          reason: 'promoted',
          field: 'role',
          method: 'manual',
          count: 1,
          enabled: true,
          reference: 'r1',
        },
      }),
      entry({ actor: { type: 'platform', id: randomUUID() } }),
    ];
    for (const e of edges) await write(id, e);
    expect(await verify(id)).toEqual({ ok: true, rows: edges.length });
  });

  it('renders JSON exactly as Postgres does, escapes and key order included', async () => {
    const odd = 'quote " back \\ tab \t nl \n cr \r ff \f bs \b bell \u0007';
    const fields = {
      zz: pgJsonString(odd),
      a: pgJsonString('non-ascii é'),
      bb: '12',
      b: 'null',
      ab: 'true',
    };
    const fromDb = await asAdmin(async (c) => {
      const r = await c.query<{ t: string }>(
        `select jsonb_build_object('zz', $1::text, 'a', $2::text, 'bb', 12, 'b', null,
                                   'ab', true)::text as t`,
        [odd, 'non-ascii é'],
      );
      return r.rows[0]?.t;
    });
    expect(pgJsonObject(fields)).toBe(fromDb);
  });

  it('refuses a malformed known head, and accepts an intact chain against its recorded head', async () => {
    const id = await freshBusiness();
    await write(id);
    const recorded = { seq: 1, hash: (await list(id))[0]?.hash ?? '' };
    expect(await withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, recorded))).toEqual({
      ok: true,
      rows: 1,
    });
    for (const bad of [
      { seq: Number.NaN, hash: recorded.hash },
      { seq: -5, hash: recorded.hash },
      { seq: 0, hash: recorded.hash },
      { seq: 1.5, hash: recorded.hash },
      { seq: 1, hash: 'deadbeef' },
    ]) {
      await expect(
        withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, bad)),
        JSON.stringify(bad),
      ).rejects.toThrow(TypeError);
    }
  });

  it('takes registered meta keys only, so personal data has no key to arrive under', async () => {
    const id = await freshBusiness();
    // Names that a word deny-list misses (joined words), and plain ones.
    for (const key of [
      'name',
      'surname',
      'fullname',
      'username',
      'phone',
      'msisdn',
      'whatsapp',
      'email',
      'emailaddress',
      'remote_addr',
      'ipaddr',
      'birthdate',
      'apikey',
      'authtoken',
      'note',
    ]) {
      await expect(write(id, entry({ meta: { [key]: 'x' } })), key).rejects.toThrow(TypeError);
      expect(await rawInsert(id, { ...base, meta: JSON.stringify({ [key]: 'x' }) }), key).toBe(
        '23514',
      );
    }
  });

  it("holds each registered key to its value's format", async () => {
    const id = await freshBusiness();
    for (const meta of [
      { field: 'Jane_Doe' },
      { method: 'jane.doe' },
      { role: '15555550123' },
      { reason: '' },
      { count: '12' },
      { count: Number.MAX_SAFE_INTEGER },
      { enabled: 'yes' },
      { reference: '' },
    ] as Record<string, unknown>[]) {
      await expect(
        write(id, entry({ meta: meta as AuditEntry['meta'] })),
        JSON.stringify(meta),
      ).rejects.toThrow(TypeError);
      // The database holds each key to the same format.
      expect(
        await rawInsert(id, { ...base, meta: JSON.stringify(meta) }),
        JSON.stringify(meta),
      ).toBe('23514');
    }
  });

  it('refuses meta that is not a plain object: a Date, a Map, an object with no prototype', async () => {
    const id = await freshBusiness();
    const bare = Object.assign(Object.create(null) as object, { field: 'x' });
    for (const [label, meta] of [
      ['a Date', new Date()],
      ['a Map', new Map([['field', 'x']])],
      ['no prototype', bare],
    ] as const) {
      await expect(
        write(id, entry({ meta: meta as unknown as AuditEntry['meta'] })),
        label,
      ).rejects.toThrow(TypeError);
    }
  });

  it('keeps the registered keys and their formats the same in audit() and in the database', async () => {
    const def = await asAdmin(
      async (c) =>
        (
          await c.query<{ def: string }>(
            `select pg_get_functiondef('audit_meta_ok'::regproc) as def`,
          )
        ).rows[0]?.def ?? '',
    );
    const inDb: Record<string, string> = {};
    for (const [, key = '', format = ''] of def.matchAll(/\('([a-z0-9_]+)', '([a-z]+)'\)/g)) {
      inDb[key] = format;
    }
    expect(inDb).toEqual({ ...META_KEYS });
  });

  it('takes only registered subject types, each with its id format', async () => {
    const id = await freshBusiness();
    for (const subject of [
      { type: 'customer', id: 'JaneDoe' },
      { type: 'user', id: '15555550123' },
      { type: 'membership', id: 'not-a-uuid' },
      { type: 'toString', id: randomUUID() },
    ]) {
      await expect(write(id, entry({ subject })), subject.type).rejects.toThrow(TypeError);
    }
    expect((await write(id, entry({ subject: { type: 'user', id: randomUUID() } }))).seq).toBe(1);
  });

  it('gives app_user exactly SELECT and INSERT on audit_logs, and nothing on the heads', async () => {
    const privileges = await asAdmin(async (c) => {
      const r = await c.query<{ t: string; p: string }>(
        `select t, p from unnest(array['audit_logs', 'audit_chain_heads']) as t,
                unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                             'TRIGGER']) as p
         where has_table_privilege('app_user', t, p)
            or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                and has_any_column_privilege('app_user', t, p))
         order by t, p`,
      );
      return r.rows.map((x) => `${x.t}:${x.p}`);
    });
    expect(privileges).toEqual(['audit_logs:INSERT', 'audit_logs:SELECT']);
  });

  it('refuses a malformed page request', async () => {
    for (const options of [
      { afterSeq: Number.NaN },
      { afterSeq: -1 },
      { limit: 0 },
      { limit: 1001 },
    ]) {
      await expect(
        withBusiness(testDb.db, a, (ctx) => listAuditLog(ctx, options)),
        JSON.stringify(options),
      ).rejects.toThrow(TypeError);
    }
  });
});

describe('verifyAuditChain() against the table owner changing the table', () => {
  /** Runs `change` as app_owner, then `check`, then `undo`, whatever happens. */
  async function asOwnerChanged(change: string[], undo: string[], check: () => Promise<void>) {
    const owner = testDb.pool('app_owner');
    try {
      for (const statement of change) await owner.query(statement);
      await check();
    } finally {
      for (const statement of undo) await owner.query(statement);
    }
  }

  /** The verifier's verdict, a refusal (an error) counting as not ok. */
  const verdict = (id: string, head?: { seq: number; hash: string }) =>
    withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, head)).catch(() => ({
      ok: false as const,
      reason: 'refused',
    }));

  async function anchoredBusiness() {
    const id = await freshBusiness();
    await write(id, entry({ meta: { count: 1 } }));
    await write(id, entry({ meta: { count: 2 } }));
    const rows = await list(id);
    return { id, head: { seq: 2, hash: rows[1]?.hash ?? '' } };
  }

  it('reads actor_type as is: a cast the enum owner adds is never used, and is reported', async () => {
    const { id, head } = await anchoredBusiness();
    await asOwnerChanged(
      [
        `create function public.pt_actor_text(audit_actor_type) returns text language sql
           immutable as $f$ select case $1::text when 'platform' then 'user' else $1::text end $f$`,
        'grant execute on function public.pt_actor_text(audit_actor_type) to app_user',
        'create cast (audit_actor_type as text) with function public.pt_actor_text(audit_actor_type)',
      ],
      [
        'drop cast if exists (audit_actor_type as text)',
        'drop function if exists public.pt_actor_text(audit_actor_type)',
      ],
      async () => {
        await tamper(
          `update audit_logs set actor_type = 'platform', actor_id = actor_id
                      where business_id = $1 and seq = 1`,
          [id],
        );
        expect(await verdict(id, head)).toMatchObject({ ok: false, reason: 'schema' });
      },
    );
    // Without the cast, the changed row itself is caught.
    expect(await verdict(id, head)).toMatchObject({ ok: false, brokenAt: 1, reason: 'hash' });
  });

  it.each([
    [
      'a restrictive policy that shows the verifier other rows',
      [
        `create policy pt_hide on audit_logs as restrictive for select
           using (strpos(current_query(), 'pg_catalog.to_char') = 0)`,
      ],
      ['drop policy if exists pt_hide on audit_logs'],
    ],
    [
      'a dropped unique key (two rows for one seq)',
      ['alter table audit_logs drop constraint audit_logs_business_seq_key'],
      [
        'alter table audit_logs add constraint audit_logs_business_seq_key unique (business_id, seq)',
      ],
    ],
    [
      'an extra column',
      ['alter table audit_logs add column pt_shadow boolean'],
      ['alter table audit_logs drop column if exists pt_shadow'],
    ],
    [
      'a child table whose rows a SELECT also returns',
      ['create table public.pt_child () inherits (public.audit_logs)'],
      ['drop table if exists public.pt_child'],
    ],
    [
      'a rule on the table',
      ['create rule pt_rule as on insert to audit_logs where false do instead nothing'],
      ['drop rule if exists pt_rule on audit_logs'],
    ],
  ])('reports %s as schema, before reading a row', async (_label, change, undo) => {
    const { id, head } = await anchoredBusiness();
    await asOwnerChanged(change, undo, async () => {
      expect(await verdict(id, head)).toMatchObject({ ok: false, reason: 'schema' });
    });
    expect(await verdict(id, head)).toEqual({ ok: true, rows: 2 });
  });

  // The chain trigger as built, with `edit` applied to its body (`undo` reverses it).
  const chainTrigger = (from: string, to: string) => `do $d$ declare src text; begin
      select prosrc into src from pg_proc where oid = 'public.audit_logs_chain'::regproc;
      execute format('create or replace function public.audit_logs_chain() returns trigger
        language plpgsql security definer set search_path = pg_catalog, pg_temp as %L',
        replace(src, ${pgLiteral(from)}, ${pgLiteral(to)}));
    end $d$`;
  const pgLiteral = (s: string) => `'${s.replaceAll("'", "''")}'`;
  const forgedActor = `BEGIN NEW.actor_id := '00000000-0000-4000-8000-000000000000';`;

  it.each([
    [
      'a chain trigger function the owner replaced (it forges the actor before hashing)',
      [chainTrigger('BEGIN', forgedActor)],
      [chainTrigger(forgedActor, 'BEGIN')],
    ],
    [
      'a disabled append-only trigger',
      ['alter table audit_logs disable trigger audit_logs_no_update_or_delete'],
      ['alter table audit_logs enable trigger audit_logs_no_update_or_delete'],
    ],
    [
      'a dropped meta check',
      ['alter table audit_logs drop constraint audit_logs_meta_check'],
      ['alter table audit_logs add constraint audit_logs_meta_check check (audit_meta_ok(meta))'],
    ],
  ])('reports %s as schema: the write path is checked too', async (_label, change, undo) => {
    const { id, head } = await anchoredBusiness();
    await asOwnerChanged(change, undo, async () => {
      expect(await verdict(id, head)).toMatchObject({ ok: false, reason: 'schema' });
    });
    expect(await verdict(id, head)).toEqual({ ok: true, rows: 2 });
  });

  it('reports a replaced meta check function as schema', async () => {
    const { id, head } = await anchoredBusiness();
    const original = await asAdmin(
      async (c) =>
        (
          await c.query<{ def: string }>(
            `select pg_get_functiondef('audit_meta_ok'::regproc) as def`,
          )
        ).rows[0]?.def ?? '',
    );
    await asOwnerChanged(
      [
        `create or replace function public.audit_meta_ok(m jsonb) returns boolean language sql
           immutable parallel safe set search_path = pg_catalog as $f$ select true $f$`,
      ],
      [original],
      async () => {
        expect(await verdict(id, head)).toMatchObject({ ok: false, reason: 'schema' });
      },
    );
    expect(await verdict(id, head)).toEqual({ ok: true, rows: 2 });
  });

  it("leaves the caller's transaction as it found it: search_path restored, usable after", async () => {
    const { id } = await anchoredBusiness();
    const seen = await withBusiness(testDb.db, id, async (ctx) => {
      const before = (
        await ctx.tx.execute<{ p: string }>(sql`select current_setting('search_path') as p`)
      ).rows[0]?.p;
      const result = await verifyAuditChain(ctx);
      const after = (
        await ctx.tx.execute<{ p: string }>(sql`select current_setting('search_path') as p`)
      ).rows[0]?.p;
      await ctx.tx.execute(sql`select count(*) from audit_logs`);
      return { before, after, result };
    });
    expect(seen.after).toBe(seen.before);
    expect(seen.after).not.toBe('pg_catalog');
    expect(seen.result).toEqual({ ok: true, rows: 2 });
  });

  it('is never ok when a view stands in for the table', async () => {
    const { id, head } = await anchoredBusiness();
    await asOwnerChanged(
      [
        'alter table audit_logs rename to pt_audit_logs_real',
        'create view public.audit_logs as select * from public.pt_audit_logs_real',
        'grant select on public.audit_logs to app_user',
      ],
      [
        'drop view if exists public.audit_logs',
        'alter table if exists pt_audit_logs_real rename to audit_logs',
      ],
      async () => {
        expect(await verdict(id, head)).toMatchObject({ ok: false, reason: 'schema' });
      },
    );
    expect(await verdict(id, head)).toEqual({ ok: true, rows: 2 });
  });
});

describe('the application roles resolve names in public only', () => {
  const connectionString = (role: 'app_user' | 'app_platform' | 'app_marketplace' | 'app_auth') =>
    (testDb.pool(role).options as { connectionString: string }).connectionString;

  it('ignores a search_path the database owner sets: audit() still writes the real chain', async () => {
    const id = await freshBusiness();
    await write(id, entry({ meta: { count: 1 } }));
    const owner = testDb.pool('app_owner');
    await owner.query('create schema pt_shadow');
    await owner.query('create table pt_shadow.audit_logs (like public.audit_logs including all)');
    await owner.query(
      'grant usage on schema pt_shadow to app_user, app_platform, app_marketplace, app_auth',
    );
    await owner.query('grant select, insert on pt_shadow.audit_logs to app_user');
    await owner.query(`alter database "${testDb.name}" set search_path = pt_shadow, public`);
    try {
      for (const role of ['app_user', 'app_platform', 'app_marketplace', 'app_auth'] as const) {
        const c = new pg.Client({ connectionString: connectionString(role) });
        await c.connect();
        try {
          expect(
            (await c.query<{ p: string }>("select current_setting('search_path') as p")).rows[0]?.p,
            role,
          ).toBe('public');
        } finally {
          await c.end();
        }
      }
      // A fresh pool, so its connection starts under the database's new setting.
      const fresh = new pg.Pool({ connectionString: connectionString('app_user'), max: 1 });
      try {
        await withBusiness(drizzle({ client: fresh }), id, (ctx) =>
          audit(ctx, entry({ meta: { count: 2 } })),
        );
      } finally {
        await fresh.end();
      }
      expect((await list(id)).map((r) => r.seq)).toEqual([1, 2]);
    } finally {
      await owner.query(`alter database "${testDb.name}" reset search_path`);
      await owner.query('drop schema pt_shadow cascade');
    }
  });
});
