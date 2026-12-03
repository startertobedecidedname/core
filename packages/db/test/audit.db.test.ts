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
  meta: { fields: ['name'] },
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
      meta: { fields: ['name'] },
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
    ['meta that is not a plain object', { meta: [1, 2] as unknown as Record<string, unknown> }],
    ['meta over 4 KiB', { meta: { blob: 'x'.repeat(5000) } }],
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
    ).rejects.toThrow();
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
    await tamper('delete from audit_logs where business_id = $1 and seq = 3', [id]);
    // Truncating the end of a chain leaves a valid shorter chain: callers that keep the last
    // known head (seq and hash) compare it, as this does.
    expect(await withBusiness(testDb.db, id, (ctx) => verifyAuditChain(ctx, { seq: 3 }))).toEqual({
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
