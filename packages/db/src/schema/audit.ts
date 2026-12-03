// The audit log (ARCHITECTURE §12, GUARDRAILS §4): who did what, to what, and when, for every
// money, auth, settings, payments-connection and vault action. Append-only and hash-chained per
// business.
//
// The migration adds what replay cannot see: FORCE RLS, the grants (SELECT and INSERT only), the
// BEFORE INSERT trigger that numbers and chains each row, and the triggers that reject UPDATE,
// DELETE and TRUNCATE for every role, the owner included.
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
    // Ids and codes only, never personal data (GUARDRAILS §3).
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    // Set by the insert trigger: the previous row's hash ('' for the first), and this row's.
    prevHash: text('prev_hash').notNull().default(''),
    hash: text('hash').notNull().default(''),
  },
  (t) => [
    unique('audit_logs_business_seq_key').on(t.businessId, t.seq),
    check('audit_logs_action_check', sql`${t.action} ~ '^[a-z][a-z_]*(\\.[a-z][a-z_]*)+$'`),
    check(
      'audit_logs_subject_type_check',
      sql`${t.subjectType} ~ '^[a-z][a-z_]*$' and length(${t.subjectType}) <= 64`,
    ),
    check('audit_logs_subject_id_check', sql`length(${t.subjectId}) between 1 and 128`),
    check(
      'audit_logs_meta_check',
      sql`jsonb_typeof(${t.meta}) = 'object' and octet_length(${t.meta}::text) <= 4096`,
    ),
    check(
      'audit_logs_hash_check',
      sql`${t.hash} ~ '^[0-9a-f]{64}$' and (${t.prevHash} = '' or ${t.prevHash} ~ '^[0-9a-f]{64}$')`,
    ),
    tenantPolicy('business_id'),
  ],
).enableRLS();
