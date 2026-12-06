// Jobs (ARCHITECTURE §11). The queues live in the `pgboss` schema, created in migration 0005 from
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
import { businesses, NO_BUSINESS_CONTEXT_SQL, tenantPolicy } from './tenancy.js';

/**
 * The transactional outbox. A business write enqueues a job by inserting a row here, in its own
 * tenant transaction, as app_user; RLS ties the row to that business. The worker (app_platform)
 * relays pending rows into pg-boss one business at a time, inside that business's context, and
 * marks them relayed. app_user has no privilege in the pgboss schema at all.
 *
 * A (queue, key) pair is unique within a business for as long as the row is kept: a repeated key
 * enqueues nothing.
 */
/**
 * The outbox scan's transaction-local setting (ARCHITECTURE §3): set only by the tenancy module's
 * outbox scan, refused on entry by withBusiness(), and never stored as a default.
 */
export const OUTBOX_SCAN_SETTING = 'app.outbox_scan';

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
    /**
     * When the relay handed the row to pg-boss (the pg-boss job id is this row's id). A row the
     * relay cannot hand over yet (a queue or payload shape its release does not know, mid-deploy)
     * stays pending, never refused: a later relay that knows it sends it.
     */
    relayedAt: timestamp('relayed_at', { withTimezone: true }),
    /**
     * Set when the relay held the row back (a payload its parser refused): the row is not tried
     * again before this time, with back-off, so a held row never keeps its business at the front of
     * the relay or its own business's newer rows behind it. Null for a row never held.
     */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  },
  (t) => [
    // Also the tenant index: its first column is business_id.
    unique('job_outbox_business_queue_key').on(t.businessId, t.queue, t.key),
    index('job_outbox_pending')
      .on(t.businessId, t.createdAt)
      .where(sql`relayed_at is null`),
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
    tenantPolicy('business_id'),
    // A named lookup before a business context exists (ARCHITECTURE §3, registry.ts): the relay
    // finds which businesses have pending rows. Keyed on its own transaction-local setting, which
    // only the tenancy module's outbox scan sets (scanPendingOutbox, outboxTotals), and which
    // returns business ids, counts and ages only. It matches nothing inside a business context, so
    // the setting can never widen what a business's own transaction sees. The rows themselves are
    // read inside each business's own context.
    pgPolicy('job_outbox_relay_scan', {
      as: 'permissive',
      for: 'select',
      to: 'app_platform',
      using: sql.raw(
        `current_setting('${OUTBOX_SCAN_SETTING}', true) = 'on' and relayed_at is null and ${NO_BUSINESS_CONTEXT_SQL}`,
      ),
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
