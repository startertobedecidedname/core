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
  // A business's own values of overridable settings, every version (P0-20).
  business_settings: 'business_id',
};

export const GLOBAL_TABLES: Readonly<Record<string, string>> = {
  // Product-lead ruling, 2026-12-03: events that belong to no business (sign-ins, platform staff,
  // the billing system) are chained at platform level. app_user may only insert; app_platform reads.
  platform_audit_logs: 'the platform-level audit chain: events with no business, no business data',
  platform_audit_chain_head: 'the head of the platform audit chain (one row, trigger-written)',
  platform_settings:
    'platform-wide setting values, every version (P0-20): the same for every business, no ' +
    'business data; a business own value is a business_settings row',
};
