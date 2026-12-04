// Every table in schema `public` is registered here exactly once (tenancy-coverage.db.test.ts):
//
// - TENANT_TABLES: business-owned. The value is the column that holds the business id. The table has
//   RLS enabled and forced, only the tenant policy (schema/tenancy.ts), and an index whose first
//   column is that column.
// - GLOBAL_TABLES: not business-owned. The value is the reason. Such a table must not hold any
//   business's data.
//
// - TENANT_POLICY_EXCEPTIONS: a tenant table's policies beyond the tenant template. Each is a named,
//   exact policy with a reason (ARCHITECTURE §3: a narrow lookup policy for one purpose). Any other
//   extra policy fails the coverage check.
//
// - TENANT_GRANT_EXCEPTIONS: privileges app_platform or app_marketplace holds on a tenant table
//   (otherwise none), each with a reason. The tenant policy still applies to them.
//
// Stale entries fail too, so this list cannot drift from the database.

export const TENANT_TABLES: Readonly<Record<string, string>> = {
  // The tenant root: a business sees only its own row.
  businesses: 'id',
  memberships: 'business_id',
  audit_logs: 'business_id',
  audit_chain_heads: 'business_id',
  job_outbox: 'business_id',
};

/** An extra policy on a tenant table, exactly as Postgres prints it back. */
export interface TenantPolicyException {
  readonly name: string;
  /** pg_policy.polcmd: r (select), a (insert), w (update), d (delete), * (all). */
  readonly cmd: 'r' | 'a' | 'w' | 'd' | '*';
  readonly roles: readonly string[];
  readonly using: string | null;
  readonly check: string | null;
  readonly reason: string;
}

export const TENANT_POLICY_EXCEPTIONS: Readonly<Record<string, readonly TenantPolicyException[]>> =
  {
    job_outbox: [
      {
        name: 'job_outbox_relay_scan',
        cmd: 'r',
        roles: ['app_platform'],
        using: '((relayed_at IS NULL) AND (rejected_at IS NULL))',
        check: null,
        reason:
          'the job relay (ARCHITECTURE §11) finds which businesses have pending outbox rows; it ' +
          'reads pending rows only (ids and codes, which the job queue holds for every business ' +
          "anyway) and relays them inside each business's own context. Two reviews (P0-12).",
      },
    ],
  };

export const GLOBAL_TABLES: Readonly<Record<string, string>> = {
  // Product-lead ruling, 2026-12-03: events that belong to no business (sign-ins, platform staff,
  // the billing system) are chained at platform level. app_user may only insert; app_platform reads.
  platform_audit_logs: 'the platform-level audit chain: events with no business, no business data',
  platform_audit_chain_head: 'the head of the platform audit chain (one row, trigger-written)',
  worker_heartbeats:
    'liveness of the job scheduler and workers (ARCHITECTURE §11): a heartbeat name and a time, ' +
    'no business data',
};

/** A privilege app_platform or app_marketplace holds on a tenant table (otherwise they hold none). */
export interface TenantGrantException {
  readonly role: 'app_platform' | 'app_marketplace';
  /** Table privileges, or column ones (has_any_column_privilege): SELECT, INSERT, UPDATE. */
  readonly privileges: readonly ('SELECT' | 'INSERT' | 'UPDATE')[];
  readonly reason: string;
}

export const TENANT_GRANT_EXCEPTIONS: Readonly<Record<string, readonly TenantGrantException[]>> = {
  job_outbox: [
    {
      role: 'app_platform',
      privileges: ['SELECT', 'UPDATE'],
      reason:
        'the job relay reads pending rows and marks them relayed or rejected (UPDATE of those ' +
        'columns only), inside each business own context (ARCHITECTURE §11).',
    },
  ],
};
