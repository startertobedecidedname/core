// `pnpm seed` (P0-21): the six seed businesses and their staff, written as app_user through
// withBusiness(), idempotently.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { describe, expect, inject, it } from 'vitest';
import { createDatabase, dropDatabase, withAdmin } from '../src/admin.js';
import { closePool, createPool } from '../src/pool.js';
import { roleUrl } from '../src/roles.js';
import { memberships } from '../src/schema/tenancy.js';
import { getBusiness, listMemberships } from '../src/tenancy/repositories.js';
import { withBusiness, type Database } from '../src/tenancy/context.js';
import { SEED_BUSINESSES } from '../src/seed/fixtures.js';
import { seedDatabase } from '../src/seed/seed.js';
import { createTestBusiness, useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

const nth = <T>(items: readonly T[], i = 0): T => {
  const item = items[i];
  if (item === undefined) throw new Error(`no item ${String(i)}`);
  return item;
};

/** Every seed business and its memberships, as each business's own context sees them. */
async function snapshot(db: Database) {
  return Promise.all(
    SEED_BUSINESSES.map((b) =>
      withBusiness(db, b.id, async (ctx) => ({
        business: await getBusiness(ctx, b.id),
        members: await listMemberships(ctx),
      })),
    ),
  );
}

describe('seedDatabase()', () => {
  it('writes the six businesses, inactive, and their staff', async () => {
    const result = await seedDatabase(testDb.db, testDb.authDb);
    expect(result).toEqual({
      businesses: { inserted: 6, present: 0 },
      memberships: {
        inserted: SEED_BUSINESSES.reduce((n, b) => n + b.staff.length, 0),
        present: 0,
      },
    });
    const rows = await snapshot(testDb.db);
    for (const [i, b] of SEED_BUSINESSES.entries()) {
      const { business, members } = nth(rows, i);
      expect(business).toMatchObject({
        id: b.id,
        name: b.name,
        country: b.country,
        currency: b.currency,
        timezone: b.timezone,
        locale: b.locale,
        status: 'inactive',
      });
      expect(members.map((m) => [m.userId, m.role]).sort()).toEqual(
        b.staff.map((s) => [s.userId, s.role]).sort(),
      );
    }
  });

  it('is idempotent: a second run inserts nothing and changes nothing', async () => {
    await seedDatabase(testDb.db, testDb.authDb);
    const before = await snapshot(testDb.db);
    // The first run did write: otherwise "nothing changed" would hold trivially.
    expect(before.map((r) => r.business?.id)).toEqual(SEED_BUSINESSES.map((b) => b.id));
    expect(before.every((r) => r.members.length > 0)).toBe(true);
    const again = await seedDatabase(testDb.db, testDb.authDb);
    expect(again.businesses).toEqual({ inserted: 0, present: 6 });
    expect(again.memberships.inserted).toBe(0);
    expect(await snapshot(testDb.db)).toEqual(before);
  });

  it('fills in what is missing: a removed membership comes back, the rest stays', async () => {
    await seedDatabase(testDb.db, testDb.authDb);
    const b = nth(SEED_BUSINESSES, 2);
    const staff = nth(b.staff.filter((s) => s.role !== 'owner'));
    await withBusiness(testDb.db, b.id, (ctx) =>
      ctx.tx.delete(memberships).where(eq(memberships.userId, staff.userId)),
    );
    const before = await snapshot(testDb.db);
    const result = await seedDatabase(testDb.db, testDb.authDb);
    expect(result.memberships.inserted).toBe(1);
    const after = await snapshot(testDb.db);
    expect(after.map((r) => r.business)).toEqual(before.map((r) => r.business));
    expect(nth(after, 2).members.map((m) => m.userId)).toContain(staff.userId);
  });

  it('leaves other businesses alone', async () => {
    const other = await createTestBusiness(testDb.db);
    const result = await seedDatabase(testDb.db, testDb.authDb);
    expect(result.businesses.inserted + result.businesses.present).toBe(SEED_BUSINESSES.length);
    // The real check: the seed rows are there.
    expect((await snapshot(testDb.db)).every((r) => r.business !== undefined)).toBe(true);
    const seen = await withBusiness(testDb.db, other.id, async (ctx) => ({
      business: await getBusiness(ctx, other.id),
      members: await listMemberships(ctx),
    }));
    expect(seen).toEqual({ business: other, members: [] });
  });

  it('refuses to run as any role but app_user', async () => {
    const asOwner = drizzle({ client: testDb.pool('app_owner') });
    await expect(seedDatabase(asOwner, testDb.authDb)).rejects.toThrow(
      'runs as app_user only, not app_owner',
    );
  });

  it('refuses to write accounts as any role but app_auth', async () => {
    await expect(seedDatabase(testDb.db, testDb.db)).rejects.toThrow(
      'writes accounts as app_auth only, not app_user',
    );
  });
});

describe('pnpm seed (the CLI)', () => {
  const { adminUrl, runId } = inject('platformDb');
  const cli = path.resolve(import.meta.dirname, '../src/cli/seed.ts');
  const tsx = path.resolve(import.meta.dirname, '../node_modules/.bin/tsx');
  const run = (env: Record<string, string>) =>
    spawnSync(tsx, [cli], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', DATABASE_ADMIN_URL: adminUrl, ...env },
    });

  it('creates, migrates and seeds the dev database, then a second run adds nothing', async () => {
    // A name with this run's prefix, so the run's teardown drops it even if this test fails.
    const name = `pt_${runId}_seed_cli`;
    try {
      const first = run({ PLATFORM_DEV_DATABASE: name, NODE_ENV: 'development' });
      expect(first.status, first.stderr).toBe(0);
      expect(first.stdout).toContain('businesses: 6 added, 0 already present');
      const second = run({ PLATFORM_DEV_DATABASE: name, NODE_ENV: 'development' });
      expect(second.status, second.stderr).toBe(0);
      expect(second.stdout).toContain('businesses: 0 added, 6 already present');

      const pool = createPool({ connectionString: roleUrl(adminUrl, 'app_user', name), max: 2 });
      try {
        const rows = await snapshot(drizzle({ client: pool }));
        expect(rows.map((r) => r.business?.name)).toEqual(SEED_BUSINESSES.map((b) => b.name));
      } finally {
        await closePool(pool);
      }
    } finally {
      await withAdmin(adminUrl, (client) => dropDatabase(client, name));
    }
  });

  it('refuses to run in production', () => {
    const result = run({ PLATFORM_DEV_DATABASE: `pt_${runId}_seed_prod`, NODE_ENV: 'production' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('refuses to run with NODE_ENV=production');
  });

  it('refuses a server that is not on this machine, before connecting', () => {
    // 203.0.113.0/24 is reserved for documentation (RFC 5737): nothing answers there.
    const result = spawnSync(tsx, [cli], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        DATABASE_ADMIN_URL: 'postgres://postgres@203.0.113.7:5432/postgres',
        NODE_ENV: 'development',
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('runs against a database on this machine only');
  });

  it('refuses a server named only by PGHOST that is not on this machine', () => {
    const result = spawnSync(tsx, [cli], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        DATABASE_ADMIN_URL: 'postgres:///postgres',
        PGHOST: '203.0.113.7',
        NODE_ENV: 'development',
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('runs against a database on this machine only');
  });

  it('refuses an existing database that it did not create, and leaves it untouched', async () => {
    const name = `pt_${runId}_not_seed`;
    await withAdmin(adminUrl, (client) => createDatabase(client, name));
    try {
      const result = run({ PLATFORM_DEV_DATABASE: name, NODE_ENV: 'development' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('it exists and pnpm seed did not create it');
      const owner = createPool({ connectionString: roleUrl(adminUrl, 'app_owner', name), max: 1 });
      try {
        const { rows } = await owner.query<{ n: number }>(
          `select count(*)::int as n from pg_tables where schemaname = 'public'`,
        );
        expect(rows[0]?.n).toBe(0);
      } finally {
        await closePool(owner);
      }
    } finally {
      await withAdmin(adminUrl, (client) => dropDatabase(client, name));
    }
  });

  it('refuses a database name outside [a-z0-9_]', () => {
    const result = run({ PLATFORM_DEV_DATABASE: 'dev; drop', NODE_ENV: 'development' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('database name must match');
  });
});
