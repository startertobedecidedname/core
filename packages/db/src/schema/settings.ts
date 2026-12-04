// Platform settings and per-business overrides (ROADMAP P0-20). Versioned and append-only: every
// change is a new row with the next version for its key, so every old value stays retrievable. A
// NULL value clears that scope's value (a read then falls through to the next scope).
//
// The migration adds what replay cannot see: FORCE RLS on business_settings, the grants (SELECT and
// INSERT only), the BEFORE INSERT triggers that number each key's versions, and the triggers that
// reject UPDATE, DELETE and TRUNCATE. The registry of keys, types and defaults is
// src/settings/registry.ts; the database checks only the key's and the value's shape.
import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { businesses, tenantPolicy } from './tenancy.js';

const KEY_CHECK = `'^[a-z][a-zA-Z0-9]*(\\.[a-z][a-zA-Z0-9]*)+$'`;

/** A stored value: NULL (cleared), or a small JSON number, string, boolean or array. */
const valueShape = (column: string) =>
  sql.raw(
    `${column} is null or (jsonb_typeof(${column}) in ('number', 'string', 'boolean', 'array') ` +
      `and octet_length(${column}::text) <= 1024)`,
  );

export const platformSettings = pgTable(
  'platform_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull(),
    // Set by the insert trigger: 1, 2, 3, ... per key. Any value supplied is overwritten.
    version: integer('version').notNull().default(0),
    value: jsonb('value'),
    // Set by the insert trigger (the database's time).
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('platform_settings_key_version_key').on(t.key, t.version),
    check(
      'platform_settings_key_check',
      sql`${t.key} ~ ${sql.raw(KEY_CHECK)} and length(${t.key}) <= 64`,
    ),
    check('platform_settings_version_check', sql`${t.version} >= 1`),
    check('platform_settings_value_check', valueShape('value')),
  ],
);

export const businessSettings = pgTable(
  'business_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // No cascade: a business with setting history cannot be deleted, like its audit log.
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id),
    key: text('key').notNull(),
    // Set by the insert trigger: 1, 2, 3, ... per business and key.
    version: integer('version').notNull().default(0),
    value: jsonb('value'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('business_settings_business_key_version_key').on(t.businessId, t.key, t.version),
    check(
      'business_settings_key_check',
      sql`${t.key} ~ ${sql.raw(KEY_CHECK)} and length(${t.key}) <= 64`,
    ),
    check('business_settings_version_check', sql`${t.version} >= 1`),
    check('business_settings_value_check', valueShape('value')),
    tenantPolicy('business_id'),
  ],
).enableRLS();
