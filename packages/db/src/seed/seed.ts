// Writes the seed businesses (fixtures.ts) to a database, as app_user, each inside its own tenant
// context; their members' fictional accounts are written first, as app_auth (the only role with
// grants on the identity tables). Idempotent: rows are keyed by the fixtures' fixed ids, a row
// already present is left as it is (never overwritten), and a missing one is added. So a second run adds nothing, and a run
// after a partial wipe fills the gaps.
//
// Written now: businesses (inactive, as every new business starts) and their staff memberships.
// Hours and catalogues are validated fixtures today; their tables arrive with P1-05 and P1-02,
// which extend this function (ROADMAP P0-21).
import { sql } from 'drizzle-orm';
import { users } from '../schema/auth.js';
import { businesses, memberships } from '../schema/tenancy.js';
import { withBusiness, type Database } from '../tenancy/context.js';
import { SEED_BUSINESSES, type SeedBusiness } from './fixtures.js';

export interface SeedCounts {
  /** Rows this run added. */
  readonly inserted: number;
  /** Seed rows that were already there. */
  readonly present: number;
}

export interface SeedResult {
  readonly businesses: SeedCounts;
  readonly memberships: SeedCounts;
}

/**
 * Adds whichever of `seed` (default: the committed seed businesses) is missing from `db`. Refuses to
 * run as any role but app_user, the least-privileged one (the seed must not need more), and to write
 * accounts through `authDb` as any role but app_auth.
 */
export async function seedDatabase(
  db: Database,
  authDb: Database,
  seed: readonly SeedBusiness[] = SEED_BUSINESSES,
): Promise<SeedResult> {
  // Each member's fictional account first (an example.invalid address, which receives no mail).
  const people = seed.flatMap((b) => b.staff.map((s) => s.userId));
  await authDb.transaction(async (tx) => {
    const [who] = (await tx.execute<{ role: string }>(sql`select current_user as role`)).rows;
    if (who?.role !== 'app_auth') {
      throw new Error(
        `seedDatabase() writes accounts as app_auth only, not ${who?.role ?? 'unknown'}`,
      );
    }
    if (people.length > 0) {
      await tx
        .insert(users)
        .values([...new Set(people)].map((id) => ({ id, email: seedEmail(id) })))
        .onConflictDoNothing({ target: users.id });
    }
  });
  const counts = {
    businesses: { inserted: 0, present: 0 },
    memberships: { inserted: 0, present: 0 },
  };
  for (const b of seed) {
    // One transaction per business: its row and its staff commit together.
    const added = await withBusiness(db, b.id, async (ctx) => {
      const [who] = (await ctx.tx.execute<{ role: string }>(sql`select current_user as role`)).rows;
      if (who?.role !== 'app_user') {
        throw new Error(`seedDatabase() runs as app_user only, not ${who?.role ?? 'unknown'}`);
      }
      const business = await ctx.tx
        .insert(businesses)
        .values({
          id: b.id,
          name: b.name,
          country: b.country,
          currency: b.currency,
          timezone: b.timezone,
          locale: b.locale,
        })
        .onConflictDoNothing({ target: businesses.id })
        .returning({ id: businesses.id });
      const staff =
        b.staff.length === 0
          ? []
          : await ctx.tx
              .insert(memberships)
              .values(b.staff.map((s) => ({ businessId: b.id, userId: s.userId, role: s.role })))
              .onConflictDoNothing({ target: [memberships.businessId, memberships.userId] })
              .returning({ id: memberships.id });
      return { business: business.length, staff: staff.length };
    });
    // Exact, not a guess: ON CONFLICT DO NOTHING on the key skips a row only when that row is
    // already there (and visible: it is the context's own business).
    counts.businesses.inserted += added.business;
    counts.businesses.present += 1 - added.business;
    counts.memberships.inserted += added.staff;
    counts.memberships.present += b.staff.length - added.staff;
  }
  return counts;
}

/** A seed member's fictional address, derived from its fixed id. */
export function seedEmail(userId: string): string {
  return `seed-${userId}@example.invalid`;
}
