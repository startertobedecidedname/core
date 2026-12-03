CREATE TYPE "public"."audit_actor_type" AS ENUM('user', 'system', 'platform');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"seq" bigint DEFAULT 0 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" "audit_actor_type" NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_hash" text DEFAULT '' NOT NULL,
	"hash" text DEFAULT '' NOT NULL,
	CONSTRAINT "audit_logs_business_seq_key" UNIQUE("business_id","seq"),
	CONSTRAINT "audit_logs_action_check" CHECK ("audit_logs"."action" ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$'),
	CONSTRAINT "audit_logs_subject_type_check" CHECK ("audit_logs"."subject_type" ~ '^[a-z][a-z_]*$' and length("audit_logs"."subject_type") <= 64),
	CONSTRAINT "audit_logs_subject_id_check" CHECK (length("audit_logs"."subject_id") between 1 and 128),
	CONSTRAINT "audit_logs_meta_check" CHECK (jsonb_typeof("audit_logs"."meta") = 'object' and octet_length("audit_logs"."meta"::text) <= 4096),
	CONSTRAINT "audit_logs_hash_check" CHECK ("audit_logs"."hash" ~ '^[0-9a-f]{64}$' and ("audit_logs"."prev_hash" = '' or "audit_logs"."prev_hash" ~ '^[0-9a-f]{64}$'))
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "audit_logs" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written from here (replay cannot see these; audit.db.test.ts and tenancy-coverage.db.test.ts
-- check them).
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A row's hash: SHA-256 over the previous row's hash and a canonical JSON rendering of every
-- column the row records (jsonb renders keys in a fixed order). The insert trigger and
-- verifyAuditChain() both use it, so the rule lives in one place.
CREATE FUNCTION audit_log_digest(
  p_prev_hash text, p_business_id uuid, p_seq bigint, p_at timestamptz,
  p_actor_type audit_actor_type, p_actor_id uuid, p_action text, p_subject_type text,
  p_subject_id text, p_meta jsonb
) RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(p_prev_hash || '|' || jsonb_build_object(
    'business_id', p_business_id,
    'seq', p_seq,
    'at', to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'actor_type', p_actor_type,
    'actor_id', p_actor_id,
    'action', p_action,
    'subject_type', p_subject_type,
    'subject_id', p_subject_id,
    'meta', p_meta
  )::text, 'UTF8')), 'hex')
$$;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit_log_digest(text, uuid, bigint, timestamptz, audit_actor_type, uuid, text, text, text, jsonb) TO app_user;--> statement-breakpoint
-- Numbers and chains every new row, whatever the insert supplied. The advisory lock (class 1100,
-- keyed on the business) makes concurrent writers for one business take turns, so each reads the
-- committed head of the chain; different businesses do not wait for each other.
CREATE FUNCTION audit_logs_chain() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  head record;
BEGIN
  PERFORM pg_advisory_xact_lock(1100, hashtext(NEW.business_id::text));
  SELECT l.seq, l.hash INTO head FROM audit_logs l
   WHERE l.business_id = NEW.business_id ORDER BY l.seq DESC LIMIT 1;
  NEW.seq := coalesce(head.seq, 0) + 1;
  NEW.prev_hash := coalesce(head.hash, '');
  NEW.at := clock_timestamp();
  NEW.hash := audit_log_digest(NEW.prev_hash, NEW.business_id, NEW.seq, NEW.at, NEW.actor_type,
    NEW.actor_id, NEW.action, NEW.subject_type, NEW.subject_id, NEW.meta);
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER audit_logs_chain BEFORE INSERT ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_chain();--> statement-breakpoint
-- Append-only for every role, the owner included (GUARDRAILS §4). Statement-level, so an UPDATE or
-- DELETE is refused even when RLS leaves it no rows to touch.
CREATE FUNCTION audit_logs_append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is refused', TG_OP;
END
$$;--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update_or_delete BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();--> statement-breakpoint
-- app_user may read and add entries, nothing else.
GRANT SELECT, INSERT ON "audit_logs" TO app_user;
