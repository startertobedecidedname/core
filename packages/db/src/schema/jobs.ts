// Jobs (ARCHITECTURE §11). The queues live in the `pgboss` schema, created in migration 0002 from
// pg-boss's own construction SQL; replay does not see that schema, so its privileges are checked by
// the jobs package's tests (packages/jobs/test/privileges.db.test.ts). This file declares our own
// tables in `public`: the transactional outbox and the worker heartbeat.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { businesses, tenantPolicy } from './tenancy.js';

/**
 * The transactional outbox. A business write enqueues a job by inserting a row here, in its own
 * tenant transaction, as app_user; RLS ties the row to that business. The worker (app_platform)
 * relays pending rows into pg-boss one business at a time, inside that business's context, and
 * marks them relayed. app_user has no privilege in the pgboss schema at all.
 *
 * A (queue, key) pair is unique within a business for as long as the row is kept: a repeated key
 * enqueues nothing.
 */
export const jobOutbox = pgTable(
  'job_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    queue: text('queue').notNull(),
    key: text('key').notNull(),
    /** Ids and codes only, never personal data (ARCHITECTURE §11). */
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the relay handed the row to pg-boss (the pg-boss job id is this row's id). */
    relayedAt: timestamp('relayed_at', { withTimezone: true }),
    /** When the relay refused the row (an unknown queue or an invalid payload), and why. */
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectCode: text('reject_code'),
  },
  (t) => [
    // Also the tenant index: its first column is business_id.
    unique('job_outbox_business_queue_key').on(t.businessId, t.queue, t.key),
    index('job_outbox_pending')
      .on(t.businessId)
      .where(sql`relayed_at is null and rejected_at is null`),
    // Business queues only: platform queues and dead-letter queues are never enqueued from a
    // business transaction.
    check(
      'job_outbox_queue_format',
      sql`queue ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$' and queue !~ '^platform\\.' and queue !~ '\\.dead$' and length(queue) <= 100`,
    ),
    check('job_outbox_key_format', sql`key ~ '^[A-Za-z0-9_.:-]{1,200}$'`),
    check(
      'job_outbox_payload_object',
      sql`jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4096`,
    ),
    check(
      'job_outbox_one_outcome',
      sql`(relayed_at is null or rejected_at is null) and ((rejected_at is null) = (reject_code is null))`,
    ),
    check('job_outbox_reject_code_format', sql`reject_code ~ '^[a-z][a-z_]{0,63}$'`),
    tenantPolicy('business_id'),
    // A named exception to the tenant template (ARCHITECTURE §3, registry.ts): the relay finds which
    // businesses have pending rows. It reads only pending rows, and moves them inside each
    // business's own context.
    pgPolicy('job_outbox_relay_scan', {
      as: 'permissive',
      for: 'select',
      to: 'app_platform',
      using: sql`relayed_at is null and rejected_at is null`,
    }),
  ],
).enableRLS();

/**
 * The last time each worker heartbeat ran (a global table: no business data). The worker's
 * scheduled heartbeat job writes `beat_at` with the database's time, and `/ready` compares it with
 * the database's time, so the two never mix clocks (ARCHITECTURE §5).
 */
export const workerHeartbeats = pgTable(
  'worker_heartbeats',
  {
    /** Which heartbeat: `scheduler` (the scheduled job ran, so the scheduler and a worker are up). */
    name: text('name').primaryKey(),
    beatAt: timestamp('beat_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [check('worker_heartbeats_name_format', sql`name ~ '^[a-z][a-z0-9_]{0,63}$'`)],
);
