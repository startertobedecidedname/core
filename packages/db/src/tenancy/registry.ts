// Every table in schema `public` is registered here exactly once (tenancy-coverage.db.test.ts):
//
// - TENANT_TABLES: business-owned. The value is the column that holds the business id. The table has
//   RLS enabled and forced, only the tenant policy (schema/tenancy.ts), and an index whose first
//   column is that column.
// - GLOBAL_TABLES: not business-owned. The value is the reason. Such a table must not hold any
//   business's data.
//
// Stale entries fail too, so this list cannot drift from the database.

export const TENANT_TABLES: Readonly<Record<string, string>> = {
  // The tenant root: a business sees only its own row.
  businesses: 'id',
  memberships: 'business_id',
  audit_logs: 'business_id',
  audit_chain_heads: 'business_id',
};

export const GLOBAL_TABLES: Readonly<Record<string, string>> = {
  // Identity (P0-10): a person's account belongs to no business; one account can be a customer and
  // a member of several businesses. Read and written through packages/auth only.
  users: 'accounts of people: a person belongs to no business',
  sessions: 'sign-in sessions of an account, not of a business',
  accounts: 'how an account signs in (magic link, Google, Apple), not business data',
  verifications: 'short-lived sign-in proofs (hashed magic-link tokens), not business data',
  passkeys: "an account's passkey public keys, not business data",
  // Product-lead ruling, 2026-12-03: events that belong to no business (sign-ins, platform staff,
  // the billing system) are chained at platform level. app_user may only insert; app_platform reads.
  platform_audit_logs: 'the platform-level audit chain: events with no business, no business data',
  platform_audit_chain_head: 'the head of the platform audit chain (one row, trigger-written)',
};
