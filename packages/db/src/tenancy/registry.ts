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
  // Sealed business secrets (packages/vault, ARCHITECTURE §8).
  vault_secrets: 'business_id',
  notifications: 'business_id',
  notification_log: 'business_id',
  consent_records: 'business_id',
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
        using:
          "((current_setting('app.outbox_scan'::text, true) = 'on'::text) AND (relayed_at IS NULL) AND (NULLIF(current_setting('app.business_id'::text, true), ''::text) IS NULL))",
        check: null,
        reason:
          'a lookup before a business context exists (ARCHITECTURE §3): the job relay (§11) finds ' +
          'which businesses have pending outbox rows. Keyed on its own transaction-local setting, ' +
          'set only by scanPendingOutbox() and outboxTotals() (tenancy/outbox-scan.ts), which return ' +
          "business ids, counts and ages only; the rows are read inside each business's own " +
          'context. While the setting ' +
          'is on, the policy itself would show app_platform whole pending rows, payloads included ' +
          '(the same data its relayed jobs hold); only the scan sets it (tenant-setting-scan census), ' +
          'withBusiness() refuses a connection that carries it, no stored default may set it, and ' +
          'the policy matches nothing inside a business context. Two reviews (P0-12).',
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
        "the job relay reads pending rows, marks them relayed, and sets a held row's retry time " +
        '(UPDATE of relayed_at and next_attempt_at only), ' +
        "inside each business's own context (ARCHITECTURE §11).",
    },
  ],
  notifications: [
    {
      role: 'app_platform',
      privileges: ['SELECT', 'UPDATE'],
      reason:
        'the notification worker reads a notification (its plaintext recipient included, only ' +
        'while pending) and moves it on: UPDATE of step, attempt, status, finished_at, and of ' +
        "recipient and values only to clear them; inside each business's own context " +
        '(ARCHITECTURE §10).',
    },
  ],
  notification_log: [
    {
      role: 'app_platform',
      privileges: ['INSERT'],
      reason:
        'the notification worker logs each delivery attempt (hashed recipient, codes only); it ' +
        "cannot read the log back. Inside each business's own context (ARCHITECTURE §10).",
    },
  ],
  consent_records: [
    {
      role: 'app_platform',
      privileges: ['SELECT'],
      reason:
        'the notification worker reads consent again before each delivery, so a withdrawal ' +
        "takes effect at the next send (GUARDRAILS §3.6). Inside each business's own context.",
    },
  ],
};
