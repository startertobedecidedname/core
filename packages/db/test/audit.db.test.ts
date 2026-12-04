// The append-only audit log (ROADMAP P0-11, GUARDRAILS §4): hash-chained per business, written only
// through audit(), never updated or deleted by any application role, and verifiable.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { audit, listAuditLog, verifyAuditChain, type AuditEntry } from '../src/audit/index.js';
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
    ['a meta string over 128 characters', { meta: { blob: 'x'.repeat(129) } }],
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
    for (let i = 0; i < n; i++) await write(id, entry({ meta: { step: i } }));
    return id;
  }

  it('accepts an intact chain, and an empty one', async () => {
    expect(await verify(await chainOf(3))).toEqual({ ok: true, rows: 3 });
    expect(await verify(await freshBusiness())).toEqual({ ok: true, rows: 0 });
  });

  it('detects a row whose content was changed', async () => {
    const id = await chainOf(3);
    await tamper(`update audit_logs set meta = '{"step": 99}' where business_id = $1 and seq = 2`, [
      id,
    ]);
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
      `update audit_logs set meta = '{"step": 99}',
         hash = audit_log_digest(prev_hash, business_id, seq, at, actor_type, actor_id, action,
                                 subject_type, subject_id, '{"step": 99}')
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
    for (const meta of [
      { customer: { name: 'x' } },
      { fields: ['name'] },
      { email: 'person@example.invalid' },
      { note: 'two words' },
      { amount: 1.5 },
      { ['Bad-Key']: 'x' },
      Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${String(i)}`, i])),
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
    const ok = { field: 'name', amount_minor: 1250, currency: 'EUR', paid: true, ref: 'pi_3N:x.y' };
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
    for (let i = 0; i < 3; i++) await write(id, entry({ meta: { step: i } }));
    const head = { seq: 3, hash: (await list(id))[2]?.hash ?? '' };
    // Change row 2, then recompute every hash from there on, as the table owner could.
    await tamper(`update audit_logs set meta = '{"step": 99}' where business_id = $1 and seq = 2`, [
      id,
    ]);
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
    await client.query(`begin isolation level ${isolation}`);
    await client.query(`select set_config('app.business_id', $1, true)`, [businessId]);
    const insert = () =>
      client.query<{ seq: string }>(
        `insert into audit_logs (business_id, actor_type, action, subject_type, subject_id)
         values ($1, 'system', 'x.race', 'business', 'x') returning seq`,
        [businessId],
      );
    return { client, insert };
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
      await new Promise((resolve) => setTimeout(resolve, 150));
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
