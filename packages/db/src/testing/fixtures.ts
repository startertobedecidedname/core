// Tenant fixtures for tests. Businesses are fictional and created inactive (QUALITY §1 rule 4,
// GUARDRAILS §5.4).
import type { Database } from '../tenancy/context.js';
import { createBusiness, type Business, type NewBusiness } from '../tenancy/businesses.js';
import { randomId } from '../admin.js';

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
