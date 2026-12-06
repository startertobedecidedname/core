// Notifications (ARCHITECTURE §10). Three tenant tables:
//
// - `notifications`: one row per send. It holds the recipient's plaintext addresses and the
//   template values only while the notification is pending; they are cleared when it reaches a
//   final state (a CHECK enforces it). The job that delivers it carries the row's id only (§11).
// - `notification_log`: every delivery attempt, refusal and skip. Append-only; the recipient is an
//   HMAC hash, never an address.
// - `consent_records`: consent per business, channel, recipient hash and purpose. Append-only
//   (GUARDRAILS §4): a withdrawal is a new row, and the latest row decides.
//
// The migration adds what replay cannot see: FORCE RLS, the grants, the guard that keeps a final
// notification final, the triggers that refuse UPDATE, DELETE and TRUNCATE on the two append-only
// tables, and the one that lets app_user log refusals only (packages/notify's privileges and
// delivery tests, and tenancy-coverage.db.test.ts, check them).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { businesses, tenantPolicy } from './tenancy.js';

const CHANNEL = sql.raw(`in ('email', 'sms', 'whatsapp')`);
const PURPOSE = sql.raw(`in ('transactional', 'marketing')`);
const HASH = `~ '^[0-9a-f]{64}$'`;
const EVENT = `~ '^[a-z][a-z0-9_]{0,63}$'`;
const CODE = `~ '^[a-z][a-z0-9_]{0,63}$'`;

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    /** The caller's idempotency key: a repeated send with the same key adds nothing. */
    key: text('key').notNull(),
    event: text('event').notNull(),
    purpose: text('purpose').notNull(),
    locale: text('locale').notNull(),
    /** The channels to try, in order (the fallback order). */
    channels: text('channels').array().notNull(),
    /** The recipient's HMAC hash on each of those channels, in the same order. Kept. */
    recipientHashes: text('recipient_hashes').array().notNull(),
    /** Index into `channels` of the channel being tried. */
    step: integer('step').notNull().default(0),
    /** Failed attempts on the current channel. */
    attempt: integer('attempt').notNull().default(0),
    status: text('status').notNull().default('pending'),
    /** Plaintext addresses (`{ email?, phone? }`): only while pending. */
    recipient: jsonb('recipient'),
    /** The template values: only while pending. */
    values: jsonb('values'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    // Also the tenant index: its first column is business_id.
    unique('notifications_business_key').on(t.businessId, t.key),
    check('notifications_key_format', sql`key ~ '^[A-Za-z0-9_.:-]{1,200}$'`),
    check('notifications_event_format', sql.raw(`event ${EVENT}`)),
    check('notifications_purpose', sql`purpose ${PURPOSE}`),
    check(
      'notifications_locale_format',
      sql`locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$' and char_length(locale) <= 35`,
    ),
    check(
      'notifications_plan',
      sql.raw(
        `cardinality(channels) between 1 and 3 and cardinality(recipient_hashes) = cardinality(channels)` +
          ` and channels <@ array['email', 'sms', 'whatsapp']` +
          ` and array_position(recipient_hashes, null) is null` +
          ` and array_to_string(recipient_hashes, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'`,
      ),
    ),
    check('notifications_step', sql`step >= 0 and step < cardinality(channels)`),
    check('notifications_attempt', sql`attempt >= 0 and attempt <= 100`),
    check('notifications_status', sql`status in ('pending', 'sent', 'failed')`),
    // The plaintext exists exactly while the notification is pending.
    check(
      'notifications_plaintext_only_pending',
      sql`(status = 'pending') = (recipient is not null and "values" is not null) and (status = 'pending') = (finished_at is null)`,
    ),
    check(
      'notifications_recipient_shape',
      sql`recipient is null or (jsonb_typeof(recipient) = 'object' and octet_length(recipient::text) <= 1024)`,
    ),
    check(
      'notifications_values_shape',
      sql`"values" is null or (jsonb_typeof("values") = 'object' and octet_length("values"::text) <= 8192)`,
    ),
    tenantPolicy('business_id'),
  ],
).enableRLS();

export const notificationLog = pgTable(
  'notification_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // No cascade: a business with log rows cannot be deleted, so its evidence cannot vanish.
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id),
    /** Null for a send refused before any notification was created. */
    notificationId: uuid('notification_id'),
    event: text('event').notNull(),
    channel: text('channel'),
    recipientHash: text('recipient_hash'),
    /** sent, failed (an attempt failed), refused (no consent), skipped (channel unavailable). */
    status: text('status').notNull(),
    /** The attempt on this channel, from 1; 0 for a refusal at send time. */
    attempt: integer('attempt').notNull(),
    errorCode: text('error_code'),
    /** The provider's id for a sent message. */
    providerRef: text('provider_ref'),
    loggedAt: timestamp('logged_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Also the tenant index: its first column is business_id.
    index('notification_log_business_notification').on(t.businessId, t.notificationId),
    check('notification_log_event_format', sql.raw(`event ${EVENT}`)),
    check('notification_log_channel', sql`channel is null or channel ${CHANNEL}`),
    check(
      'notification_log_recipient_hash',
      sql.raw(`recipient_hash is null or recipient_hash ${HASH}`),
    ),
    check('notification_log_status', sql`status in ('sent', 'failed', 'refused', 'skipped')`),
    check('notification_log_attempt', sql`attempt between 0 and 100`),
    check('notification_log_error_code', sql.raw(`error_code is null or error_code ${CODE}`)),
    check(
      'notification_log_outcome',
      sql`(status = 'sent') = (error_code is null) and (provider_ref is null or status = 'sent')`,
    ),
    check(
      'notification_log_provider_ref',
      sql`provider_ref is null or provider_ref ~ '^[A-Za-z0-9_.:-]{1,128}$'`,
    ),
    tenantPolicy('business_id'),
  ],
).enableRLS();

export const consentRecords = pgTable(
  'consent_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Insertion order: the latest record for a recipient, channel and purpose decides. */
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().notNull(),
    // No cascade: a business with consent records cannot be deleted (append-only evidence).
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id),
    channel: text('channel').notNull(),
    /** The recipient's HMAC hash (never the address). */
    recipientHash: text('recipient_hash').notNull(),
    purpose: text('purpose').notNull(),
    /** True: a grant. False: a withdrawal. */
    granted: boolean('granted').notNull(),
    /** Where it was given or withdrawn, as a code (`checkout`, `unsubscribe`, ...). */
    source: text('source').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Also the tenant index: its first column is business_id.
    index('consent_records_lookup').on(t.businessId, t.recipientHash, t.channel, t.purpose, t.seq),
    check('consent_records_channel', sql`channel ${CHANNEL}`),
    check('consent_records_recipient_hash', sql.raw(`recipient_hash ${HASH}`)),
    check('consent_records_purpose', sql`purpose ${PURPOSE}`),
    check('consent_records_source', sql.raw(`source ${CODE}`)),
    tenantPolicy('business_id'),
  ],
).enableRLS();
