// Platform settings and per-business overrides on the migrated database (ROADMAP P0-20): typed,
// versioned, append-only and audited. Acceptance: a change writes an audit row, and the old value
// stays retrievable.
//
// One file, one database: the platform values are shared by every test here, so each test that
// changes one restores what it found (by a new version: the history is append-only) and asserts
// relative to the history it found.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { listAuditLog, listPlatformAuditLog } from '../src/audit/index.js';
import {
  listBusinessSettingHistory,
  listPlatformSettingHistory,
  readPlatformSetting,
  readSetting,
  SettingConflictError,
  SettingNotOverridableError,
  SettingRuleError,
  SettingValueError,
  UnknownSettingError,
  writeBusinessSetting,
  writePlatformSetting,
  type SettingActor,
  type SettingKey,
} from '../src/settings/index.js';
import { withBusiness, type Database } from '../src/tenancy/context.js';
import { createTestBusiness, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

const platformDb = (): Database => drizzle({ client: testDb.pool('app_platform') });
const staff: SettingActor = { type: 'platform', id: randomUUID() };

let a: string;
let b: string;

beforeAll(async () => {
  a = (await createTestBusiness(testDb.db, { name: 'Fixture A' })).id;
  b = (await createTestBusiness(testDb.db, { name: 'Fixture B' })).id;
});

const read = <K extends SettingKey>(businessId: string, key: K) =>
  withBusiness(testDb.db, businessId, (ctx) => readSetting(ctx, key));

const platformEntries = () => listPlatformAuditLog(platformDb(), { limit: 1000 });

/** The SQLSTATE of a database error, looking through Drizzle's wrapper. */
function sqlState(e: unknown): string | undefined {
  for (let x: unknown = e; x instanceof Error; x = x.cause) {
    if ('code' in x && typeof x.code === 'string') return x.code;
  }
  return undefined;
}

async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
}

/** Runs SQL as the superuser on this file's database. */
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

/** A promise and the function that resolves it. */
function deferred(): { gate: Promise<void>; release: () => void } {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

/** Resolves once some app_user backend on this file's database waits on a lock. */
async function waitUntilAnyBlocked(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await asAdmin((c) =>
      c.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
         where datname = current_database() and usename = 'app_user' and wait_event_type = 'Lock'`,
      ),
    );
    if ((rows[0]?.n ?? 0) > 0) return;
  }
  throw new Error('no backend ever waited on a lock');
}

describe('reads', () => {
  it('give the registry default when nothing is set', async () => {
    expect(await read(a, 'trial.feeMode')).toBe('waived');
    expect(await readPlatformSetting(platformDb(), 'trial.feeMode')).toBe('waived');
    expect(await read(a, 'dunning.retryDays')).toEqual([1, 3, 5]);
  });

  it('refuse a key that is not registered', async () => {
    await expect(read(a, 'fee.percent' as SettingKey)).rejects.toBeInstanceOf(UnknownSettingError);
    await expect(
      readPlatformSetting(platformDb(), 'toString' as SettingKey),
    ).rejects.toBeInstanceOf(UnknownSettingError);
  });

  it('refuse a stored value that does not fit the type, instead of falling back', async () => {
    // Planted around the write path, as the table owner could.
    const owner = drizzle({ client: testDb.pool('app_owner') });
    await owner.execute(
      sql`insert into platform_settings (key, value) values ('dunning.pauseDay', '"7"'::jsonb)`,
    );
    await expect(read(a, 'dunning.pauseDay')).rejects.toBeInstanceOf(SettingValueError);
    await expect(readPlatformSetting(platformDb(), 'dunning.pauseDay')).rejects.toBeInstanceOf(
      SettingValueError,
    );
    await owner.execute(
      sql`insert into platform_settings (key, value) values ('dunning.pauseDay', '1.5'::jsonb)`,
    );
    await expect(read(a, 'dunning.pauseDay')).rejects.toBeInstanceOf(SettingValueError);
    await owner.execute(
      sql`insert into platform_settings (key, value) values ('dunning.pauseDay', null)`,
    );
    expect(await read(a, 'dunning.pauseDay')).toBe(7);
  });
});

describe('platform values', () => {
  it('a change writes a platform audit row naming the version and the setting', async () => {
    const before = (await platformEntries()).at(-1)?.seq ?? 0;
    const v = await writePlatformSetting(platformDb(), {
      key: 'fee.bps',
      value: 750,
      actor: staff,
    });
    expect(v).toMatchObject({ key: 'fee.bps', value: 750 });
    const after = (await platformEntries()).filter((e) => e.seq > before);
    expect(after).toEqual([
      expect.objectContaining({
        actorType: 'platform',
        actorId: staff.id,
        action: 'setting.set',
        subjectType: 'setting',
        subjectId: v.id,
        meta: { field: 'fee_bps' },
      }),
    ]);
    expect(await read(a, 'fee.bps')).toBe(750);
    expect(await readPlatformSetting(platformDb(), 'fee.bps')).toBe(750);
    await writePlatformSetting(platformDb(), { key: 'fee.bps', value: null, actor: staff });
  });

  it('every old value stays retrievable, and clearing returns to the default', async () => {
    const found = await listPlatformSettingHistory(platformDb(), 'trial.days', { limit: 1000 });
    const first = (found.at(-1)?.version ?? 0) + 1;
    const set = (value: number | null) =>
      writePlatformSetting(platformDb(), { key: 'trial.days', value, actor: staff });
    await set(14);
    await set(21);
    expect(await read(b, 'trial.days')).toBe(21);
    await set(null);
    expect(await read(b, 'trial.days')).toBe(30);
    const history = await listPlatformSettingHistory(platformDb(), 'trial.days', {
      afterVersion: first - 1,
    });
    expect(history.map((h) => [h.version, h.value])).toEqual([
      [first, 14],
      [first + 1, 21],
      [first + 2, null],
    ]);
    // app_user may read the history too (no business data in it).
    expect(
      (await listPlatformSettingHistory(testDb.db, 'trial.days', { afterVersion: first - 1 }))
        .length,
    ).toBe(3);
    const actions = (await platformEntries()).slice(-3).map((e) => e.action);
    expect(actions).toEqual(['setting.set', 'setting.set', 'setting.clear']);
  });

  it('refuses a value that does not fit, and writes neither a version nor an audit row', async () => {
    const versions = (await listPlatformSettingHistory(platformDb(), 'fee.bps')).length;
    const entries = (await platformEntries()).length;
    for (const value of [10001, -1, 8.5, '800', Number.NaN, true, [800]]) {
      await expect(
        writePlatformSetting(platformDb(), {
          key: 'fee.bps',
          value: value as number,
          actor: staff,
        }),
      ).rejects.toBeInstanceOf(SettingValueError);
    }
    await expect(
      writePlatformSetting(platformDb(), {
        key: 'trial.feeMode',
        value: 'charged' as 'waived',
        actor: staff,
      }),
    ).rejects.toBeInstanceOf(SettingValueError);
    await expect(
      writePlatformSetting(platformDb(), {
        key: 'fee.rate' as SettingKey,
        value: 1,
        actor: staff,
      }),
    ).rejects.toBeInstanceOf(UnknownSettingError);
    expect((await listPlatformSettingHistory(platformDb(), 'fee.bps')).length).toBe(versions);
    expect((await platformEntries()).length).toBe(entries);
  });

  it('refuses an actor that is not platform staff with an id', async () => {
    for (const actor of [
      { type: 'user', id: randomUUID() },
      { type: 'system' },
      { type: 'platform', id: 'not-a-uuid' },
    ]) {
      await expect(
        writePlatformSetting(platformDb(), {
          key: 'fee.bps',
          value: 800,
          actor: actor as SettingActor,
        }),
      ).rejects.toThrow(TypeError);
    }
  });

  it('app_user may read platform values but never write one', async () => {
    const e = await rejection(
      writePlatformSetting(testDb.db, { key: 'fee.bps', value: 700, actor: staff }),
    );
    expect(sqlState(e)).toBe('42501');
  });

  it('a rule over several settings is checked on write: ordering pauses after the last retry', async () => {
    const write = (key: 'dunning.retryDays' | 'dunning.pauseDay', value: unknown) =>
      writePlatformSetting(platformDb(), { key, value: value as never, actor: staff });
    await expect(write('dunning.pauseDay', 5)).rejects.toBeInstanceOf(SettingRuleError);
    await expect(write('dunning.retryDays', [1, 3, 7])).rejects.toBeInstanceOf(SettingRuleError);
    await write('dunning.retryDays', [2, 4]);
    await write('dunning.pauseDay', 5);
    expect(await read(a, 'dunning.pauseDay')).toBe(5);
    // Clearing a value is checked too: the default retries (1, 3, 5) are not before day 5.
    await expect(write('dunning.retryDays', null)).rejects.toBeInstanceOf(SettingRuleError);
    await write('dunning.pauseDay', null);
    await write('dunning.retryDays', null);
    expect(await read(a, 'dunning.retryDays')).toEqual([1, 3, 5]);
  });

  it('concurrent writes take turns, so a rule is never checked against a stale value', async () => {
    // The race, injected: the first write holds its transaction open after writing; the second
    // must wait for it, then see its value and refuse.
    const { gate, release } = deferred();
    const { gate: written, release: wrote } = deferred();
    const client = await testDb.pool('app_platform').connect();
    const pid = (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]
      ?.pid;
    try {
      const first = platformDb().transaction(async (tx) => {
        await writePlatformSetting(tx, { key: 'dunning.pauseDay', value: 6, actor: staff });
        wrote();
        await gate;
      });
      await written;
      // Valid against the committed pause day (7), not against the pending one (6).
      const second = writePlatformSetting(drizzle({ client }), {
        key: 'dunning.retryDays',
        value: [1, 3, 6],
        actor: staff,
      }).then(
        () => 'written',
        (e: unknown) => e,
      );
      await waitUntilBlocked(pid ?? -1);
      release();
      await first;
      expect(await second).toBeInstanceOf(SettingRuleError);
    } finally {
      client.release();
    }
    expect(await read(a, 'dunning.pauseDay')).toBe(6);
    expect(await read(a, 'dunning.retryDays')).toEqual([1, 3, 5]);
    await writePlatformSetting(platformDb(), {
      key: 'dunning.pauseDay',
      value: null,
      actor: staff,
    });
  });
});

describe('business overrides', () => {
  const override = (businessId: string, value: number | null, actor = staff) =>
    withBusiness(testDb.db, businessId, (ctx) =>
      writeBusinessSetting(ctx, { key: 'trial.days', value, actor }),
    );

  it('resolve as the business value, then the platform value, then the default', async () => {
    expect(await read(a, 'trial.days')).toBe(30);
    await writePlatformSetting(platformDb(), { key: 'trial.days', value: 45, actor: staff });
    expect(await read(a, 'trial.days')).toBe(45);
    await override(a, 60);
    expect(await read(a, 'trial.days')).toBe(60);
    expect(await read(b, 'trial.days')).toBe(45); // B keeps the platform value
    await override(a, null);
    expect(await read(a, 'trial.days')).toBe(45);
    await writePlatformSetting(platformDb(), { key: 'trial.days', value: null, actor: staff });
    expect(await read(a, 'trial.days')).toBe(30);
  });

  it("a change writes a row in the business's own audit log, and the history keeps every value", async () => {
    const before = await withBusiness(testDb.db, b, (ctx) => listAuditLog(ctx, { limit: 1000 }));
    const v1 = await override(b, 10);
    const v2 = await override(b, 12);
    const after = await withBusiness(testDb.db, b, (ctx) => listAuditLog(ctx, { limit: 1000 }));
    expect(after.slice(before.length)).toEqual([
      expect.objectContaining({
        businessId: b,
        actorType: 'platform',
        actorId: staff.id,
        action: 'setting.set',
        subjectType: 'setting',
        subjectId: v1.id,
        meta: { field: 'trial_days' },
      }),
      expect.objectContaining({ subjectId: v2.id }),
    ]);
    const history = await withBusiness(testDb.db, b, (ctx) =>
      listBusinessSettingHistory(ctx, 'trial.days'),
    );
    expect(history.map((h) => [h.id, h.value])).toEqual([
      [v1.id, 10],
      [v2.id, 12],
    ]);
    expect(history.map((h) => h.version)).toEqual([1, 2]);
    expect(await read(b, 'trial.days')).toBe(12);
    await override(b, null);
  });

  it('only an overridable setting takes a business value', async () => {
    await expect(
      withBusiness(testDb.db, a, (ctx) =>
        writeBusinessSetting(ctx, { key: 'fee.bps', value: 100, actor: staff }),
      ),
    ).rejects.toBeInstanceOf(SettingNotOverridableError);
    // A row planted around the write path is never read for a setting that is not overridable.
    await withBusiness(testDb.db, a, (ctx) =>
      ctx.tx.execute(
        sql`insert into business_settings (business_id, key, value)
            values (${a}, 'fee.bps', '100'::jsonb)`,
      ),
    );
    expect(await read(a, 'fee.bps')).toBe(800);
  });

  it('refuses a business value that does not fit, with nothing written', async () => {
    const entries = await withBusiness(testDb.db, a, (ctx) => listAuditLog(ctx, { limit: 1000 }));
    await expect(override(a, 91)).rejects.toBeInstanceOf(SettingValueError);
    await expect(override(a, 3.5)).rejects.toBeInstanceOf(SettingValueError);
    await expect(
      override(a, 10, { type: 'user', id: randomUUID() } as unknown as SettingActor),
    ).rejects.toThrow(TypeError);
    expect(
      await withBusiness(testDb.db, a, (ctx) => listAuditLog(ctx, { limit: 1000 })),
    ).toHaveLength(entries.length);
  });

  it('a change rolled back leaves neither a version nor an audit row', async () => {
    const count = () =>
      withBusiness(testDb.db, a, async (ctx) => ({
        versions: (await listBusinessSettingHistory(ctx, 'trial.days')).length,
        entries: (await listAuditLog(ctx, { limit: 1000 })).length,
      }));
    const before = await count();
    await expect(
      withBusiness(testDb.db, a, async (ctx) => {
        await writeBusinessSetting(ctx, { key: 'trial.days', value: 40, actor: staff });
        throw new Error('the caller fails afterwards');
      }),
    ).rejects.toThrow('the caller fails afterwards');
    expect(await count()).toEqual(before);
  });

  it('two writers of one business value at once: the second is refused, never lost', async () => {
    // The race, injected: the first writer holds its transaction open after writing; the second
    // takes the same version, waits for the first, and is refused once the first is done.
    const { gate, release } = deferred();
    const { gate: written, release: wrote } = deferred();
    const first = withBusiness(testDb.db, b, async (ctx) => {
      await writeBusinessSetting(ctx, { key: 'trial.days', value: 20, actor: staff });
      wrote();
      await gate;
    });
    await written;
    const second = withBusiness(testDb.db, b, (ctx) =>
      writeBusinessSetting(ctx, { key: 'trial.days', value: 25, actor: staff }),
    ).then(
      () => 'written',
      (e: unknown) => e,
    );
    await waitUntilAnyBlocked();
    release();
    await first;
    expect(await second).toBeInstanceOf(SettingConflictError);
    expect(await read(b, 'trial.days')).toBe(20);
    await override(b, null);
  });
});

describe('append-only', () => {
  it.each(['platform_settings', 'business_settings'])(
    '%s: the application roles hold no UPDATE, DELETE or TRUNCATE',
    async (table) => {
      const { rows } = await testDb.pool().query<{ role: string; p: string }>(
        `select r as role, p from unnest(array['app_user', 'app_platform', 'app_marketplace']) r,
                unnest(array['UPDATE', 'DELETE', 'TRUNCATE']) p
         where has_table_privilege(r, $1, p)`,
        [`public.${table}`],
      );
      expect(rows).toEqual([]);
    },
  );

  it.each([
    ['platform_settings', "update platform_settings set value = '1'::jsonb"],
    ['platform_settings', 'delete from platform_settings'],
    ['platform_settings', 'truncate platform_settings'],
    ['business_settings', "update business_settings set value = '1'::jsonb"],
    ['business_settings', 'delete from business_settings'],
    ['business_settings', 'truncate business_settings'],
  ])('%s: the table owner is refused too: %s', async (_table, statement) => {
    const e = await rejection(testDb.pool('app_owner').query(statement));
    expect((e as Error).message).toMatch(/is append-only: (UPDATE|DELETE|TRUNCATE) is refused/);
  });

  it('the version is numbered by the database, whatever an insert supplies', async () => {
    const before = await listPlatformSettingHistory(platformDb(), 'trial.feeMode');
    await platformDb().execute(
      sql`insert into platform_settings (key, version, value, created_at)
          values ('trial.feeMode', 99, '"waived"'::jsonb, '2000-01-01')`,
    );
    const after = await listPlatformSettingHistory(platformDb(), 'trial.feeMode');
    const added = after.at(-1);
    expect(added?.version).toBe((before.at(-1)?.version ?? 0) + 1);
    expect(added?.createdAt.getUTCFullYear()).not.toBe(2000);
  });

  it('app_marketplace reads neither table', async () => {
    for (const table of ['platform_settings', 'business_settings']) {
      const e = await rejection(testDb.pool('app_marketplace').query(`select 1 from ${table}`));
      expect(sqlState(e)).toBe('42501');
    }
  });
});
