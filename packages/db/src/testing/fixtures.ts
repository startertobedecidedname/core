// Tenant fixtures for tests. Businesses are fictional and created inactive (QUALITY §1 rule 4,
// GUARDRAILS §5.4).
import type { Database } from '../tenancy/context.js';
import { createBusiness, type Business, type NewBusiness } from '../tenancy/businesses.js';
import { randomId } from '../admin.js';
import { users } from '../schema/auth.js';

/** Creates an inactive fictional business through the repository (so, under its own context). */
export function createTestBusiness(
  db: Database,
  overrides: Partial<NewBusiness> = {},
): Promise<Business> {
  return createBusiness(db, {
    name: `Fixture Business ${randomId(3)}`,
    country: 'PT',
    currency: 'EUR',
    timezone: 'Europe/Lisbon',
    locale: 'pt-PT',
    ...overrides,
  });
}

/**
 * Creates a fictional account (an `example.invalid` address, which can never receive mail). `authDb`
 * is the app_auth database (TestDatabase.authDb): no other application role may write accounts.
 */
export async function createTestUser(authDb: Database): Promise<{ id: string; email: string }> {
  const [user] = await authDb
    .insert(users)
    .values({ email: `user-${randomId(6)}@example.invalid` })
    .returning({ id: users.id, email: users.email });
  if (!user) throw new Error('createTestUser(): the insert returned no row');
  return user;
}
