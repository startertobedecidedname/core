CREATE TABLE "consent_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "consent_records_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"business_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"recipient_hash" text NOT NULL,
	"purpose" text NOT NULL,
	"granted" boolean NOT NULL,
	"source" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_records_channel" CHECK (channel in ('email', 'sms', 'whatsapp')),
	CONSTRAINT "consent_records_recipient_hash" CHECK (recipient_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "consent_records_purpose" CHECK (purpose in ('transactional', 'marketing')),
	CONSTRAINT "consent_records_source" CHECK (source ~ '^[a-z][a-z0-9_]{0,63}$')
);
--> statement-breakpoint
ALTER TABLE "consent_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notification_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"notification_id" uuid,
	"event" text NOT NULL,
	"channel" text,
	"recipient_hash" text,
	"status" text NOT NULL,
	"attempt" integer NOT NULL,
	"error_code" text,
	"provider_ref" text,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_log_event_format" CHECK (event ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "notification_log_channel" CHECK (channel is null or channel in ('email', 'sms', 'whatsapp')),
	CONSTRAINT "notification_log_recipient_hash" CHECK (recipient_hash is null or recipient_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "notification_log_status" CHECK (status in ('sent', 'failed', 'refused', 'skipped')),
	CONSTRAINT "notification_log_attempt" CHECK (attempt between 0 and 100),
	CONSTRAINT "notification_log_error_code" CHECK (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "notification_log_outcome" CHECK ((status = 'sent') = (error_code is null) and (provider_ref is null or status = 'sent')),
	CONSTRAINT "notification_log_provider_ref" CHECK (provider_ref is null or provider_ref ~ '^[A-Za-z0-9_.:-]{1,128}$')
);
--> statement-breakpoint
ALTER TABLE "notification_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"key" text NOT NULL,
	"event" text NOT NULL,
	"purpose" text NOT NULL,
	"locale" text NOT NULL,
	"channels" text[] NOT NULL,
	"recipient_hashes" text[] NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"recipient" jsonb,
	"values" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "notifications_business_key" UNIQUE("business_id","key"),
	CONSTRAINT "notifications_key_format" CHECK (key ~ '^[A-Za-z0-9_.:-]{1,200}$'),
	CONSTRAINT "notifications_event_format" CHECK (event ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "notifications_purpose" CHECK (purpose in ('transactional', 'marketing')),
	CONSTRAINT "notifications_locale_format" CHECK (locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$' and char_length(locale) <= 35),
	CONSTRAINT "notifications_plan" CHECK (cardinality(channels) between 1 and 3 and cardinality(recipient_hashes) = cardinality(channels) and channels <@ array['email', 'sms', 'whatsapp'] and array_position(recipient_hashes, null) is null and array_to_string(recipient_hashes, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'),
	CONSTRAINT "notifications_step" CHECK (step >= 0 and step < cardinality(channels)),
	CONSTRAINT "notifications_attempt" CHECK (attempt >= 0 and attempt <= 100),
	CONSTRAINT "notifications_status" CHECK (status in ('pending', 'sent', 'failed')),
	CONSTRAINT "notifications_plaintext_only_pending" CHECK ((status = 'pending') = (recipient is not null and "values" is not null) and (status = 'pending') = (finished_at is null)),
	CONSTRAINT "notifications_recipient_shape" CHECK (recipient is null or (jsonb_typeof(recipient) = 'object' and octet_length(recipient::text) <= 1024)),
	CONSTRAINT "notifications_values_shape" CHECK ("values" is null or (jsonb_typeof("values") = 'object' and octet_length("values"::text) <= 8192))
);
--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_records_lookup" ON "consent_records" USING btree ("business_id","recipient_hash","channel","purpose","seq");--> statement-breakpoint
CREATE INDEX "notification_log_business_notification" ON "notification_log" USING btree ("business_id","notification_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "consent_records" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "notification_log" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "notifications" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written from here. Replay sees neither FORCE, grants nor triggers; packages/notify tests and
-- tenancy-coverage.db.test.ts check them.
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_log" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consent_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- notifications. app_user (send()) adds a row in its own business and reads back only its id and
-- key: it can never read a stored address or value. app_platform (the delivery worker) reads the
-- row inside the business's context and moves it on; it neither adds nor removes rows.
GRANT INSERT ("business_id", "key", "event", "purpose", "locale", "channels", "recipient_hashes", "recipient", "values") ON "notifications" TO app_user;--> statement-breakpoint
GRANT SELECT ("id", "business_id", "key") ON "notifications" TO app_user;--> statement-breakpoint
GRANT SELECT ON "notifications" TO app_platform;--> statement-breakpoint
GRANT UPDATE ("step", "attempt", "status", "recipient", "values", "finished_at") ON "notifications" TO app_platform;--> statement-breakpoint
-- A notification in a final state stays final, with its plaintext cleared (the CHECK above).
CREATE FUNCTION notifications_final_stays_final() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'notification % is final', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER notifications_final_stays_final BEFORE UPDATE ON "notifications"
  FOR EACH ROW EXECUTE FUNCTION notifications_final_stays_final();--> statement-breakpoint
-- notification_log and consent_records are append-only (GUARDRAILS §4): no UPDATE, DELETE or
-- TRUNCATE statement succeeds, whoever runs it. Statement-level, so it is refused even when RLS
-- leaves it no rows. The times come from the database: neither role may write them.
CREATE FUNCTION notify_append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is refused', TG_TABLE_NAME, TG_OP;
END
$$;--> statement-breakpoint
CREATE TRIGGER notification_log_no_update_or_delete BEFORE UPDATE OR DELETE ON "notification_log"
  FOR EACH STATEMENT EXECUTE FUNCTION notify_append_only();--> statement-breakpoint
CREATE TRIGGER notification_log_no_truncate BEFORE TRUNCATE ON "notification_log"
  FOR EACH STATEMENT EXECUTE FUNCTION notify_append_only();--> statement-breakpoint
CREATE TRIGGER consent_records_no_update_or_delete BEFORE UPDATE OR DELETE ON "consent_records"
  FOR EACH STATEMENT EXECUTE FUNCTION notify_append_only();--> statement-breakpoint
CREATE TRIGGER consent_records_no_truncate BEFORE TRUNCATE ON "consent_records"
  FOR EACH STATEMENT EXECUTE FUNCTION notify_append_only();--> statement-breakpoint
-- send() logs only refusals, so app_user may add nothing else: a delivery outcome ('sent',
-- 'failed', 'skipped') is evidence only the worker (app_platform) writes.
CREATE FUNCTION notification_log_app_user_refusals_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'app_user' AND (NEW.status <> 'refused' OR NEW.attempt <> 0) THEN
    RAISE EXCEPTION 'notification_log: app_user logs refusals only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER notification_log_app_user_refusals_only BEFORE INSERT ON "notification_log"
  FOR EACH ROW EXECUTE FUNCTION notification_log_app_user_refusals_only();--> statement-breakpoint
-- notification_log: send() logs refusals (app_user); the worker logs attempts (app_platform).
-- Neither reads it back here; the provider's id is the worker's alone.
GRANT INSERT ("business_id", "notification_id", "event", "channel", "recipient_hash", "status", "attempt", "error_code") ON "notification_log" TO app_user;--> statement-breakpoint
GRANT INSERT ("business_id", "notification_id", "event", "channel", "recipient_hash", "status", "attempt", "error_code", "provider_ref") ON "notification_log" TO app_platform;--> statement-breakpoint
-- consent_records: app_user records and reads consent in its own business; the worker reads it
-- again before each delivery, so a withdrawal takes effect at the next send.
GRANT SELECT ON "consent_records" TO app_user;--> statement-breakpoint
GRANT INSERT ("business_id", "channel", "recipient_hash", "purpose", "granted", "source") ON "consent_records" TO app_user;--> statement-breakpoint
GRANT SELECT ON "consent_records" TO app_platform;
