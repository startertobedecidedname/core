// Writes the seed businesses (fixtures.ts) to a database, as app_user, each inside its own tenant
// context. Idempotent: rows are keyed by the fixtures' fixed ids, a row already present is left as
// it is (never overwritten), and a missing one is added. So a second run adds nothing, and a run
// after a partial wipe fills the gaps.
//
// Written now: businesses (inactive, as every new business starts) and their staff memberships.
// Hours and catalogues are validated fixtures today; their tables arrive with P1-05 and P1-02,
// which extend this function (ROADMAP P0-21).
import { businesses, memberships } from '../schema/tenancy.js';
import { withBusiness, type Database } from '../tenancy/context.js';
import { SEED_BUSINESSES, type SeedBusiness } from './fixtures.js';

export interface SeedCounts {
  readonly inserted: number;
  readonly present: number;
}

export interface SeedResult {
  readonly businesses: SeedCounts;
  readonly memberships: SeedCounts;
}

/** Adds whichever of `seed` (default: the committed seed businesses) is missing from `db`. */
export async function seedDatabase(
  db: Database,
  seed: readonly SeedBusiness[] = SEED_BUSINESSES,
): Promise<SeedResult> {
  let businessesInserted = 0;
  let membershipsInserted = 0;
  let membershipsTotal = 0;
  for (const b of seed) {
    // One transaction per business: its row and its staff commit together.
    const added = await withBusiness(db, b.id, async (ctx) => {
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
    businessesInserted += added.business;
    membershipsInserted += added.staff;
    membershipsTotal += b.staff.length;
  }
  return {
    businesses: { inserted: businessesInserted, present: seed.length - businessesInserted },
    memberships: { inserted: membershipsInserted, present: membershipsTotal - membershipsInserted },
  };
}
