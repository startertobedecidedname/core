// Tenancy tables (ARCHITECTURE §3). The tenant is the business. Every business-owned table carries
// `business_id uuid not null`, an index whose first column is `business_id`, and the tenant policy
// below, with RLS enabled and forced. `businesses` is the tenant root: its policy is keyed on `id`.
//
// The migration that creates these tables also forces RLS and grants privileges to app_user; the
// replay gate cannot see either, so tenancy-coverage.db.test.ts checks them.
import { sql, type SQL } from 'drizzle-orm';
import {
  char,
  check,
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';

/** The transaction-local setting that carries the current business (withBusiness). */
export const TENANT_SETTING = 'app.business_id';

/**
 * The current business, or NULL when no context is set. `missing_ok` plus `nullif` make a query
 * without context match nothing, instead of failing or matching everything: an unset setting reads
 * as NULL, and a setting reset at the end of a transaction reads as ''.
 */
export const CURRENT_BUSINESS_SQL = `nullif(current_setting('${TENANT_SETTING}', true), '')::uuid`;

/** True only outside any business context: for a lookup that must never run inside one. */
export const NO_BUSINESS_CONTEXT_SQL = `nullif(current_setting('${TENANT_SETTING}', true), '') is null`;

/** The template's check on `column` as Postgres prints it back (pg_get_expr), for catalog checks. */
export const renderedTenantCheck = (column: string): string =>
  `(${column} = (NULLIF(current_setting('${TENANT_SETTING}'::text, true), ''::text))::uuid)`;

/**
 * The RLS policy template (ARCHITECTURE §3): rows are visible and writable only when `column`
 * equals the current business. One permissive policy for every command, for every role, so that
 * even the table owner (RLS is forced) sees nothing without context.
 */
export function tenantPolicy(column: string) {
  const predicate: SQL = sql.raw(`${column} = ${CURRENT_BUSINESS_SQL}`);
  return pgPolicy('tenant_isolation', {
    as: 'permissive',
    for: 'all',
    to: 'public',
    using: predicate,
    withCheck: predicate,
  });
}

/**
 * Business lifecycle states. New businesses start `inactive` (QUALITY §1 rule 4). The transitions
 * belong to signup, risk review and closure (Phase 1); this table only stores the state.
 */
export const businessStatus = pgEnum('business_status', [
  'inactive',
  'active',
  'held',
  'suspended',
  'closed',
]);

/**
 * Business roles (product-lead ruling, 2026-12-03). What each may do is the permission map in
 * packages/auth (roles.ts), the one place permission checks are decided.
 */
export const businessRole = pgEnum('business_role', [
  'owner',
  'manager',
  'cashier',
  'kitchen',
  'driver',
]);

export const businesses = pgTable(
  'businesses',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    /** ISO 3166-1 alpha-2. */
    country: char('country', { length: 2 }).notNull(),
    /** ISO 4217; one currency per business in v1 (ARCHITECTURE §4). */
    currency: char('currency', { length: 3 }).notNull(),
    /** IANA time zone (ARCHITECTURE §5). */
    timezone: text('timezone').notNull(),
    /** BCP 47 default locale (ARCHITECTURE §6). */
    locale: text('locale').notNull(),
    status: businessStatus('status').notNull().default('inactive'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [
    check('businesses_name_not_blank', sql`char_length(btrim(name)) between 1 and 200`),
    check('businesses_country_format', sql`country ~ '^[A-Z]{2}$'`),
    check('businesses_currency_format', sql`currency ~ '^[A-Z]{3}$'`),
    check('businesses_timezone_not_blank', sql`char_length(timezone) between 1 and 64`),
    check(
      'businesses_locale_format',
      sql`locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$' and char_length(locale) <= 35`,
    ),
    tenantPolicy('id'),
  ],
).enableRLS();

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    /** The member's account (a global user: one account can belong to several businesses). */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: businessRole('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Also the tenant index: its first column is business_id.
    unique('memberships_business_user_key').on(t.businessId, t.userId),
    // An account's memberships across businesses (deleting an account checks them).
    index('memberships_user_id_idx').on(t.userId),
    tenantPolicy('business_id'),
  ],
).enableRLS();
