// The platform audit log (product-lead ruling, 2026-12-03): events with no business (sign-ins,
// platform staff, the billing system) in one platform-level chain, append-only and verifiable like a
// business's log (GUARDRAILS §4). app_user may only add entries; app_platform reads and verifies.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import {
  audit,
  listAuditLog,
  listPlatformAuditLog,
  platformAudit,
  verifyPlatformAuditChain,
  type AuditEntry,
} from '../src/audit/index.js';
import type { Database } from '../src/tenancy/context.js';
import { withBusiness } from '../src/tenancy/context.js';
import { createTestBusiness, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

// One file, one database: every test here shares the platform chain, so assertions are relative to
// the head each test finds (never absolute counts on a shared table: QUALITY §1 rule 4).
const platformDb = (): Database => drizzle({ client: testDb.pool('app_platform') });

const entry = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  actor: { type: 'user', id: randomUUID() },
  action: 'auth.sign_in',
  subject: { type: 'user', id: randomUUID() },
  meta: { method: 'magic_link' },
  ...overrides,
});

const all = () => listPlatformAuditLog(platformDb(), { limit: 1000 });
const head = async () => (await all()).at(-1);
const verify = (knownHead?: { seq: number; hash: string }) =>
  verifyPlatformAuditChain(platformDb(), knownHead);

/** Runs SQL as the superuser on this file's database (an attacker with full access). */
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
const tamper = (statement: string, params: unknown[] = []) =>
  asAdmin(async (c) => {
    await c.query('begin');
    await c.query('set local session_replication_role = replica');
    await c.query(statement, params);
    await c.query('commit');
  });

/** The SQLSTATE of a database error, looking through Drizzle's wrapper. */
function sqlState(e: unknown): string | undefined {
  for (let x: unknown = e; x instanceof Error; x = x.cause) {
    if ('code' in x && typeof x.code === 'string') return x.code;
  }
  return undefined;
}

/** Resolves once backend `pid` waits on a lock: the database's own state, not a wall-clock sleep. */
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

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => sqlState(e) ?? (e instanceof Error ? e.message : 'unknown'),
  );

/** A raw insert as `role`: the SQLSTATE it fails with, or 'ok'. */
function rawInsert(columns: Record<string, string | null>, role: 'app_user' = 'app_user') {
  const names = Object.keys(columns);
  const values = names.map((n) => (columns[n] === null ? null : String(columns[n])));
  return outcome(
    testDb.pool(role).query(
      `insert into platform_audit_logs (${names.join(', ')})
         values (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`,
      values,
    ),
  );
}

const base = {
  actor_type: 'system',
  actor_id: null,
  action: 'x.raw',
  subject_type: 'user',
  subject_id: 'x',
  meta: '{}',
} as const;

describe('platformAudit()', () => {
  it('records an event with no business, numbered and chained after the head', async () => {
    const before = await head();
    const e = entry();
    await platformAudit(testDb.db, e);
    const after = await head();
    expect(after).toMatchObject({
      seq: (before?.seq ?? 0) + 1,
      prevHash: before?.hash ?? '',
      actorType: 'user',
      actorId: e.actor.id,
      action: 'auth.sign_in',
      subjectType: 'user',
      subjectId: e.subject.id,
      meta: { method: 'magic_link' },
    });
    expect(after?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(after?.at).toBeInstanceOf(Date);
  });

  it("joins the caller's transaction: a rollback writes nothing and leaves no gap", async () => {
    const before = await head();
    await expect(
      testDb.db.transaction(async (tx) => {
        await platformAudit(tx, entry({ action: 'auth.rolled_back' }));
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect((await head())?.seq).toBe(before?.seq);
    await platformAudit(testDb.db, entry());
    expect((await head())?.seq).toBe((before?.seq ?? 0) + 1);
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('ignores a seq, time or hash supplied in the insert: the database computes them', async () => {
    const before = await head();
    expect(
      await rawInsert({
        ...base,
        seq: '99999',
        at: '2000-01-01',
        prev_hash: '0'.repeat(64),
        hash: 'f'.repeat(64),
      }),
    ).toBe('ok');
    const after = await head();
    expect(after?.seq).toBe((before?.seq ?? 0) + 1);
    expect(after?.hash).not.toBe('f'.repeat(64));
    expect(after?.at.getUTCFullYear()).toBeGreaterThan(2000);
    expect(await verify()).toMatchObject({ ok: true });
  });

  it("stays apart from every business's chain", async () => {
    const business = (await createTestBusiness(testDb.db)).id;
    await withBusiness(testDb.db, business, (ctx) =>
      audit(ctx, { ...entry(), action: 'business.update' }),
    );
    const before = await head();
    await platformAudit(testDb.db, entry());
    const logged = await withBusiness(testDb.db, business, (ctx) => listAuditLog(ctx));
    expect(logged.map((r) => r.seq)).toEqual([1]);
    expect((await head())?.prevHash).toBe(before?.hash);
  });

  it('numbers concurrent writes without a gap or a clash', async () => {
    const before = (await head())?.seq ?? 0;
    await Promise.all(Array.from({ length: 8 }, () => platformAudit(testDb.db, entry())));
    const seqs = (await all()).map((r) => r.seq).filter((s) => s > before);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => before + n));
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('takes turns: a second writer waits for the first to commit, then follows it', async () => {
    const one = await testDb.pool().connect();
    const two = await testDb.pool().connect();
    const insert = (c: pg.PoolClient) =>
      c.query(`insert into platform_audit_logs (actor_type, action, subject_type, subject_id)
               values ('system', 'x.race', 'user', 'x')`);
    try {
      const pid = (await two.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]?.pid;
      await one.query('begin');
      await two.query('begin');
      await insert(one);
      let settled = false;
      const second = insert(two).then(() => {
        settled = true;
      });
      await waitUntilBlocked(pid ?? -1);
      expect(settled).toBe(false); // parked behind the first writer's lock on the head
      await one.query('commit');
      await second;
      await two.query('commit');
    } finally {
      one.release();
      two.release();
    }
    expect(await verify()).toMatchObject({ ok: true });
  });
});

describe('the database keeps the platform log append-only', () => {
  it('lets app_user add entries but never read, update, delete or truncate them', async () => {
    await platformAudit(testDb.db, entry());
    const user = testDb.pool();
    for (const statement of [
      'select * from platform_audit_logs',
      `update platform_audit_logs set action = 'x.changed'`,
      'delete from platform_audit_logs',
      'truncate platform_audit_logs',
    ]) {
      expect(await outcome(user.query(statement)), statement).toBe('42501');
    }
  });

  it('lets app_platform read and add entries, but never update, delete or truncate them', async () => {
    await platformAudit(platformDb(), entry({ actor: { type: 'platform', id: randomUUID() } }));
    const platform = testDb.pool('app_platform');
    expect(await outcome(platform.query('select 1 from platform_audit_logs'))).toBe('ok');
    for (const statement of [
      `update platform_audit_logs set action = 'x.changed'`,
      'delete from platform_audit_logs',
      'truncate platform_audit_logs',
    ]) {
      expect(await outcome(platform.query(statement)), statement).toBe('42501');
    }
  });

  it('refuses an owner UPDATE or DELETE that would touch no row: the trigger is statement-level', async () => {
    const owner = testDb.pool('app_owner');
    for (const statement of [
      `update platform_audit_logs set action = 'x.changed' where false`,
      'delete from platform_audit_logs where false',
    ]) {
      await expect(owner.query(statement), statement).rejects.toThrow(
        /platform_audit_logs is append-only/,
      );
    }
  });

  it("leaves a caller's transaction as it found it: search_path restored, usable after", async () => {
    await platformAudit(testDb.db, entry());
    const seen = await platformDb().transaction(async (tx) => {
      const path = async () =>
        (await tx.execute<{ p: string }>(sql`select current_setting('search_path') as p`)).rows[0]
          ?.p;
      // A transaction passed where a handle is expected: what a caller already in one would do.
      const joined = tx as unknown as Database;
      const before = await path();
      const result = await verifyPlatformAuditChain(joined);
      const after = await path();
      const listed = await listPlatformAuditLog(joined, { limit: 1 });
      return { before, after, result, listed: listed.length };
    });
    expect(seen.after).toBe(seen.before);
    expect(seen.result).toMatchObject({ ok: true });
    expect(seen.listed).toBe(1);
  });

  it('has row-level security on and forced, for the table owner too', async () => {
    const flags = await asAdmin(async (c) => {
      const r = await c.query<{ on: boolean; forced: boolean }>(
        `select relrowsecurity as on, relforcerowsecurity as forced from pg_class
          where oid = 'public.platform_audit_logs'::regclass`,
      );
      return r.rows[0];
    });
    expect(flags).toEqual({ on: true, forced: true });
  });

  it('never shows app_user the numbered row in the error for a refused insert', async () => {
    await platformAudit(testDb.db, entry());
    const headHash = (await head())?.hash ?? '';
    const error: unknown = await testDb
      .pool()
      .query(
        `insert into platform_audit_logs (id, seq, at, actor_type, actor_id, action, subject_type,
                                          subject_id, meta, prev_hash, hash)
         values (default, default, default, 'system', null, 'x.probe', 'user', 'x',
                 '{"email": 1}', default, default)`,
      )
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(sqlState(error)).toBe('23514');
    const detail = (error as { detail?: string }).detail ?? '';
    expect(detail).not.toContain(headHash);
    expect(String(error)).not.toContain(headHash);
  });

  it('gives no application role EXECUTE on either digest function: only the triggers hash', async () => {
    const granted = await asAdmin(async (c) => {
      const r = await c.query<{ x: string }>(
        `select r || ':' || f as x
           from unnest(array['app_user', 'app_platform', 'app_marketplace', 'app_auth']) as r,
                unnest(array['audit_log_digest', 'platform_audit_log_digest']) as f
          where has_function_privilege(r, f::regproc, 'EXECUTE')`,
      );
      return r.rows.map((x) => x.x);
    });
    expect(granted).toEqual([]);
  });

  it('refuses UPDATE, DELETE and TRUNCATE by app_owner: the trigger rejects them', async () => {
    await platformAudit(testDb.db, entry());
    const owner = testDb.pool('app_owner');
    for (const statement of [
      `update platform_audit_logs set action = 'x.changed'`,
      'delete from platform_audit_logs',
      'truncate platform_audit_logs',
    ]) {
      await expect(owner.query(statement), statement).rejects.toThrow(
        /platform_audit_logs is append-only/,
      );
    }
  });

  it('gives no application role any grant on the chain head', async () => {
    for (const role of ['app_user', 'app_platform', 'app_marketplace', 'app_auth'] as const) {
      for (const statement of [
        'select * from platform_audit_chain_head',
        `update platform_audit_chain_head set seq = 0`,
        `insert into platform_audit_chain_head values ('platform', 0, '')`,
      ]) {
        expect(await outcome(testDb.pool(role).query(statement)), `${role}: ${statement}`).toBe(
          '42501',
        );
      }
    }
  });

  it('gives each role exactly its privileges on the log, and none on the head', async () => {
    const privileges = await asAdmin(async (c) => {
      const r = await c.query<{ x: string }>(
        `select r || ':' || t || ':' || p as x
           from unnest(array['app_user', 'app_platform', 'app_marketplace', 'app_auth']) as r,
                unnest(array['platform_audit_logs', 'platform_audit_chain_head']) as t,
                unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                             'TRIGGER']) as p
          where has_table_privilege(r, t, p)
             or (p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                 and has_any_column_privilege(r, t, p))
          order by 1`,
      );
      return r.rows.map((x) => x.x);
    });
    expect(privileges).toEqual([
      'app_platform:platform_audit_logs:INSERT',
      'app_platform:platform_audit_logs:SELECT',
      'app_user:platform_audit_logs:INSERT',
    ]);
  });

  it('gives app_marketplace no grant on the log', async () => {
    expect(
      await outcome(testDb.pool('app_marketplace').query('select 1 from platform_audit_logs')),
    ).toBe('42501');
    expect(
      await outcome(
        testDb.pool('app_marketplace').query(
          `insert into platform_audit_logs (actor_type, action, subject_type, subject_id)
             values ('system', 'x.y', 'user', 'x')`,
        ),
      ),
    ).toBe('42501');
  });
});

describe('what a platform entry may hold (nothing personal: an entry can never be erased)', () => {
  it('takes an opaque id as the subject, never free text such as an email address', async () => {
    await expect(
      platformAudit(
        testDb.db,
        entry({ subject: { type: 'user', id: 'jane.doe@example.invalid' } }),
      ),
    ).rejects.toThrow(TypeError);
    expect(await rawInsert({ ...base, subject_id: 'jane.doe@example.invalid' })).toBe('23514');
    expect(await rawInsert({ ...base, subject_id: 'a b' })).toBe('23514');
  });

  it('takes meta as a flat object of short codes, ids, integers and booleans', async () => {
    for (const meta of [
      { field: { email: 'x' } },
      { reference: 'person@example.invalid' },
      { reason: 'two words' },
      { count: 1.5 },
      { email: 'x' },
    ]) {
      const bad = meta as unknown as AuditEntry['meta'];
      await expect(
        platformAudit(testDb.db, entry({ meta: bad })),
        JSON.stringify(meta),
      ).rejects.toThrow(TypeError);
      expect(await rawInsert({ ...base, meta: JSON.stringify(meta) }), JSON.stringify(meta)).toBe(
        '23514',
      );
    }
  });

  it('ties the actor id to the actor type, in the database too', async () => {
    expect(await rawInsert({ ...base, actor_id: randomUUID() })).toBe('23514');
    expect(await rawInsert({ ...base, actor_type: 'user' })).toBe('23514');
  });
});

describe('verifyPlatformAuditChain()', () => {
  it('accepts the intact chain', async () => {
    await platformAudit(testDb.db, entry());
    const rows = (await all()).length;
    expect(await verify()).toEqual({ ok: true, rows });
  });

  // Each tamper below runs on its own copy of the chain's last rows, then is undone, so the shared
  // chain stays intact for the other tests.
  async function withTamper(statement: (seq: number) => string, check: (seq: number) => unknown) {
    await platformAudit(testDb.db, entry({ meta: { count: 1 } }));
    await platformAudit(testDb.db, entry({ meta: { count: 2 } }));
    const last = (await head())?.seq ?? 0;
    // Saved and restored inside the database, so every value (microseconds included) comes back.
    const saved = `saved_${randomUUID().replaceAll('-', '')}`;
    await asAdmin((c) =>
      c.query(`create table ${saved} as select * from platform_audit_logs where seq >= $1`, [
        last - 1,
      ]),
    );
    await tamper(statement(last));
    try {
      await check(last);
    } finally {
      await asAdmin(async (c) => {
        await c.query('begin');
        await c.query('set local session_replication_role = replica');
        await c.query('delete from platform_audit_logs where seq >= $1', [last - 1]);
        await c.query(`insert into platform_audit_logs select * from ${saved}`);
        await c.query(`drop table ${saved}`);
        await c.query('commit');
      });
    }
    expect(await verify()).toMatchObject({ ok: true });
  }

  it('does not trust the database digest function: an owner who replaces it is caught (schema)', async () => {
    const owner = testDb.pool('app_owner');
    const original = (
      await owner.query<{ def: string }>(
        `select pg_get_functiondef('platform_audit_log_digest'::regproc) as def`,
      )
    ).rows[0]?.def;
    const replace = () =>
      // The replacement vouches for every stored row by returning its stored hash.
      owner.query(`create or replace function platform_audit_log_digest(
          p_prev_hash text, p_seq bigint, p_at timestamptz, p_actor_type audit_actor_type,
          p_actor_id uuid, p_action text, p_subject_type text, p_subject_id text, p_meta jsonb)
          returns text language sql stable as $f$
        select hash from public.platform_audit_logs where seq = p_seq
      $f$`);
    try {
      await withTamper(
        (seq) => `update platform_audit_logs set meta = '{"count": 99}' where seq = ${String(seq)}`,
        async (seq) => {
          await replace();
          expect(await verify()).toMatchObject({ ok: false, reason: 'schema' });
          if (original) await owner.query(original);
          expect(await verify()).toMatchObject({ ok: false, brokenAt: seq, reason: 'hash' });
        },
      );
    } finally {
      if (original) await owner.query(original);
    }
  });

  it('reports a changed table (a restrictive policy) as schema, before reading a row', async () => {
    const owner = testDb.pool('app_owner');
    try {
      await owner.query(`create policy pt_hide on platform_audit_logs as restrictive for select
                           using (strpos(current_query(), 'pg_catalog.to_char') = 0)`);
      expect(await verify()).toMatchObject({ ok: false, reason: 'schema' });
    } finally {
      await owner.query('drop policy if exists pt_hide on platform_audit_logs');
    }
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('detects a row whose content was changed', async () => {
    await withTamper(
      (seq) => `update platform_audit_logs set meta = '{"count": 99}' where seq = ${String(seq)}`,
      async (seq) => {
        expect(await verify()).toMatchObject({ ok: false, brokenAt: seq, reason: 'hash' });
      },
    );
  });

  it('detects a changed actor, not just meta', async () => {
    await withTamper(
      (seq) =>
        `update platform_audit_logs set actor_id = '${randomUUID()}' where seq = ${String(seq - 1)}`,
      async (seq) => {
        expect(await verify()).toMatchObject({ ok: false, brokenAt: seq - 1, reason: 'hash' });
      },
    );
  });

  it('detects a deleted row in the middle', async () => {
    await withTamper(
      (seq) => `delete from platform_audit_logs where seq = ${String(seq - 1)}`,
      async (seq) => {
        expect(await verify()).toMatchObject({ ok: false, brokenAt: seq - 1, reason: 'gap' });
      },
    );
  });

  it('detects a cut tail only against a head recorded earlier', async () => {
    await withTamper(
      () => 'select 1',
      async (seq) => {
        const known = await head();
        await tamper(`delete from platform_audit_logs where seq = ${String(seq)}`);
        expect(await verify()).toMatchObject({ ok: true });
        expect(await verify({ seq, hash: known?.hash ?? '' })).toMatchObject({
          ok: false,
          brokenAt: seq,
          reason: 'missing',
        });
      },
    );
  });

  it('detects a row whose hash was recomputed to hide a change: the next link breaks', async () => {
    await withTamper(
      (seq) => `update platform_audit_logs set meta = '{"count": 99}',
          hash = platform_audit_log_digest(prev_hash, seq, at, actor_type, actor_id, action,
                                           subject_type, subject_id, '{"count": 99}'::jsonb)
        where seq = ${String(seq - 1)}`,
      async (seq) => {
        expect(await verify()).toMatchObject({ ok: false, brokenAt: seq, reason: 'link' });
      },
    );
  });

  it('catches a fully recomputed tail when given the head recorded earlier', async () => {
    await withTamper(
      () => 'select 1',
      async (seq) => {
        const known = { seq, hash: (await head())?.hash ?? '' };
        await tamper(`
          do $do$ declare r record; prev text; begin
            select hash into prev from platform_audit_logs where seq = ${String(seq - 2)};
            for r in select id from platform_audit_logs where seq >= ${String(seq - 1)}
                     order by seq loop
              update platform_audit_logs set meta = '{"count": 7}', prev_hash = prev,
                hash = platform_audit_log_digest(prev, seq, at, actor_type, actor_id, action,
                                                 subject_type, subject_id, '{"count": 7}'::jsonb)
               where id = r.id returning hash into prev;
            end loop;
          end $do$`);
        expect(await verify()).toMatchObject({ ok: true });
        expect(await verify(known)).toMatchObject({ ok: false, brokenAt: seq, reason: 'anchor' });
      },
    );
  });
});

describe('the platform hash', () => {
  it('covers every recorded column, and differs from a business row with the same content', async () => {
    const args = [
      `''`,
      '1::bigint',
      `'2026-01-01T00:00:00Z'::timestamptz`,
      `'user'::audit_actor_type`,
      `'${randomUUID()}'::uuid`,
      `'a.b'`,
      `'user'`,
      `'x'`,
      `'{}'::jsonb`,
    ];
    const variants = [
      `'${'0'.repeat(64)}'`,
      '2::bigint',
      `'2026-01-01T00:00:00.000001Z'::timestamptz`,
      `'platform'::audit_actor_type`,
      `'${randomUUID()}'::uuid`,
      `'a.c'`,
      `'session'`,
      `'y'`,
      `'{"k": 1}'::jsonb`,
    ];
    const digest = (xs: string[]) => `platform_audit_log_digest(${xs.join(', ')})`;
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
    const business = await asAdmin(async (c) => {
      const r = await c.query<{ d: string }>(
        `select audit_log_digest('', null, 1, '2026-01-01T00:00:00Z', 'user', $1, 'a.b', 'user',
                                 'x', '{}') as d`,
        [args[4]?.slice(1, 37)],
      );
      return r.rows[0]?.d;
    });
    expect(Object.values(row)).not.toContain(business);
  });
});

describe('second review round', () => {
  it('ignores a client-chosen id, so INSERT ... ON CONFLICT DO NOTHING cannot leave a gap', async () => {
    const before = (await head())?.seq ?? 0;
    const fixed = randomUUID();
    const insert = (onConflict: string) =>
      testDb.pool().query(
        `insert into platform_audit_logs (id, actor_type, action, subject_type, subject_id)
         values ($1, 'system', 'x.retry', 'user', 'x') ${onConflict}`,
        [fixed],
      );
    await insert('');
    await insert('on conflict do nothing');
    await platformAudit(testDb.db, entry());
    expect((await all()).filter((r) => r.seq > before).map((r) => r.seq)).toEqual([
      before + 1,
      before + 2,
      before + 3,
    ]);
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('refuses a malformed known head or page request', async () => {
    const h = await head();
    for (const bad of [
      { seq: Number.NaN, hash: h?.hash ?? '' },
      { seq: -5, hash: h?.hash ?? '' },
      { seq: 1, hash: 'deadbeef' },
    ]) {
      await expect(verify(bad), JSON.stringify(bad)).rejects.toThrow(TypeError);
    }
    for (const options of [{ afterSeq: -1 }, { limit: 0 }, { limit: Number.NaN }]) {
      await expect(listPlatformAuditLog(platformDb(), options)).rejects.toThrow(TypeError);
    }
  });

  it('refuses meta keys that name personal data, and unregistered subject types', async () => {
    for (const key of ['email_domain', 'ipaddr', 'session_token', 'msisdn']) {
      const meta = { [key]: 'x' };
      await expect(platformAudit(testDb.db, entry({ meta }))).rejects.toThrow(TypeError);
      expect(await rawInsert({ ...base, meta: JSON.stringify(meta) })).toBe('23514');
    }
    await expect(
      platformAudit(testDb.db, entry({ subject: { type: 'customer', id: randomUUID() } })),
    ).rejects.toThrow(TypeError);
  });
});

// Kept last: a sanity check that this file left the shared chain intact.
describe('after every test above', () => {
  it('the platform chain still verifies', async () => {
    expect(await verify()).toMatchObject({ ok: true });
  });
});
