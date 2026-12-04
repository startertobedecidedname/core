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
};

export const GLOBAL_TABLES: Readonly<Record<string, string>> = {
  worker_heartbeats:
    'liveness of the job scheduler and workers (ARCHITECTURE §11): a heartbeat name and a time, ' +
    'no business data',
};
