// The audit log (ARCHITECTURE §12, GUARDRAILS §4): who did what, to what, and when, for every
// money, auth, settings, payments-connection and vault action. Append-only and hash-chained per
// business.
//
// The migration adds what replay cannot see: FORCE RLS, the grants (SELECT and INSERT only), the
// meta shape function, the BEFORE INSERT trigger that numbers and chains each row, and the triggers
// that reject UPDATE, DELETE and TRUNCATE statements (the table owner can still switch triggers
// off: see ARCHITECTURE §12 for what the chain does and does not prove).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { businesses, tenantPolicy } from './tenancy.js';

export const auditActorType = pgEnum('audit_actor_type', ['user', 'system', 'platform']);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // No cascade: a business with audit entries cannot be deleted, so its evidence cannot vanish.
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id),
    // Set by the insert trigger: 1, 2, 3, ... per business. Any value supplied is overwritten.
    seq: bigint('seq', { mode: 'number' }).notNull().default(0),
    // Set by the insert trigger (clock_timestamp(), after the chain lock is taken).
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorType: auditActorType('actor_type').notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    // Ids, codes, integers and booleans only, never personal data (GUARDRAILS §3): an entry can
    // never be changed or erased, so nothing personal may enter it.
    meta: jsonb('meta').$type<Record<string, string | number | boolean>>().notNull().default({}),
    // Set by the insert trigger: the previous row's hash ('' for the first), and this row's.
    prevHash: text('prev_hash').notNull().default(''),
    hash: text('hash').notNull().default(''),
  },
  (t) => [
    unique('audit_logs_business_seq_key').on(t.businessId, t.seq),
    check('audit_logs_seq_check', sql`${t.seq} >= 1`),
    check(
      'audit_logs_action_check',
      sql`${t.action} ~ '^[a-z][a-z_]*(\\.[a-z][a-z_]*)+$' and length(${t.action}) <= 128`,
    ),
    // A system actor has no id; a user or platform actor always has one.
    check('audit_logs_actor_check', sql`(${t.actorType} = 'system') = (${t.actorId} is null)`),
    check(
      'audit_logs_subject_type_check',
      sql`${t.subjectType} ~ '^[a-z][a-z_]*$' and length(${t.subjectType}) <= 64`,
    ),
    // An opaque id (a uuid, a provider reference): never free text such as an email address.
    check('audit_logs_subject_id_check', sql`${t.subjectId} ~ '^[A-Za-z0-9_-]{1,128}$'`),
    // A flat object of short codes, ids, integers and booleans (migration 0002, audit_meta_ok).
    check('audit_logs_meta_check', sql`audit_meta_ok(${t.meta})`),
    check(
      'audit_logs_hash_check',
      sql`${t.hash} ~ '^[0-9a-f]{64}$' and (${t.prevHash} = '' or ${t.prevHash} ~ '^[0-9a-f]{64}$')`,
    ),
    tenantPolicy('business_id'),
  ],
).enableRLS();

// The head of each business's chain: the last seq and hash. Written only by the audit_logs insert
// trigger (SECURITY DEFINER; app_user has no grant on it). Each insert locks this row until its
// transaction ends, so writers for one business take turns. Under REPEATABLE READ or SERIALIZABLE
// a writer that missed a newer head fails with 40001 (retryable) instead of forking the chain.
export const auditChainHeads = pgTable(
  'audit_chain_heads',
  {
    businessId: uuid('business_id')
      .primaryKey()
      .references(() => businesses.id),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [check('audit_chain_heads_seq_check', sql`${t.seq} >= 0`), tenantPolicy('business_id')],
).enableRLS();

// The platform audit log (product-lead ruling, 2026-12-03): events that belong to no business, such
// as sign-ins, platform staff actions and billing-system actions, in one platform-level chain. It is
// a global table (no business_id, no RLS): app_user may only add entries (no SELECT, so a business
// request can never read them); app_platform may read and add (staff tools, billing, the verifier).
// The same rules as audit_logs apply: numbered and chained by the insert trigger, append-only, and
// nothing personal in an entry (migration 0003).
export const platformAuditLogs = pgTable(
  'platform_audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Set by the insert trigger: 1, 2, 3, ... Any value supplied is overwritten.
    seq: bigint('seq', { mode: 'number' }).notNull().default(0),
    // Set by the insert trigger (clock_timestamp(), after the chain lock is taken).
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    actorType: auditActorType('actor_type').notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    meta: jsonb('meta').$type<Record<string, string | number | boolean>>().notNull().default({}),
    prevHash: text('prev_hash').notNull().default(''),
    hash: text('hash').notNull().default(''),
  },
  (t) => [
    unique('platform_audit_logs_seq_key').on(t.seq),
    check('platform_audit_logs_seq_check', sql`${t.seq} >= 1`),
    check(
      'platform_audit_logs_action_check',
      sql`${t.action} ~ '^[a-z][a-z_]*(\\.[a-z][a-z_]*)+$' and length(${t.action}) <= 128`,
    ),
    check(
      'platform_audit_logs_actor_check',
      sql`(${t.actorType} = 'system') = (${t.actorId} is null)`,
    ),
    check(
      'platform_audit_logs_subject_type_check',
      sql`${t.subjectType} ~ '^[a-z][a-z_]*$' and length(${t.subjectType}) <= 64`,
    ),
    check('platform_audit_logs_subject_id_check', sql`${t.subjectId} ~ '^[A-Za-z0-9_-]{1,128}$'`),
    check('platform_audit_logs_meta_check', sql`audit_meta_ok(${t.meta})`),
    check(
      'platform_audit_logs_hash_check',
      sql`${t.hash} ~ '^[0-9a-f]{64}$' and (${t.prevHash} = '' or ${t.prevHash} ~ '^[0-9a-f]{64}$')`,
    ),
    // Row-level security, forced (migration 0004): app_platform reads; app_user and app_platform
    // add. Besides the grants, it keeps Postgres from echoing a refused row (which the insert
    // trigger has already numbered and chained) in an error, so app_user learns nothing of the
    // platform chain from a failed insert.
    pgPolicy('platform_audit_logs_read', {
      as: 'permissive',
      for: 'select',
      to: 'app_platform',
      using: sql`true`,
    }),
    pgPolicy('platform_audit_logs_add', {
      as: 'permissive',
      for: 'insert',
      to: ['app_user', 'app_platform'],
      withCheck: sql`true`,
    }),
  ],
).enableRLS();

// The head of the platform chain: one row, written only by the platform_audit_logs insert trigger
// (SECURITY DEFINER; no application role has a grant on it). Each insert locks it until its
// transaction ends, so platform writers take turns.
export const platformAuditChainHead = pgTable(
  'platform_audit_chain_head',
  {
    chain: text('chain').primaryKey(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    check('platform_audit_chain_head_chain_check', sql`${t.chain} = 'platform'`),
    check('platform_audit_chain_head_seq_check', sql`${t.seq} >= 0`),
  ],
);
