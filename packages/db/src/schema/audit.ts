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
