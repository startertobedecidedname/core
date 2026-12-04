CREATE TYPE "public"."audit_actor_type" AS ENUM('user', 'system', 'platform');--> statement-breakpoint
-- Hand-written (the meta check below needs it before the table exists). What an audit entry's meta
-- may hold: a flat object of at most 32 entries; keys are lower-case identifiers with no part (split
-- on _) that names personal data or a secret (the list is META_DENIED_WORDS in src/audit/index.ts,
-- kept equal by a test); values are short codes or ids (no spaces, no @), integers up to 15 digits,
-- or booleans. An entry can never be changed or erased, so nothing personal may enter it
-- (GUARDRAILS §3). These rules bound the shape and the key names, not what a value means.
CREATE FUNCTION audit_meta_ok(m jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN jsonb_typeof(m) IS DISTINCT FROM 'object' THEN false ELSE
    (SELECT count(*) <= 32 AND bool_and(
       e.key ~ '^[a-z][a-z0-9_]{0,63}$'
       AND NOT (string_to_array(e.key, '_') && ARRAY['name', 'email', 'mail', 'phone', 'mobile', 'tel', 'address', 'street', 'postcode', 'zip', 'ip', 'ipv4', 'ipv6', 'dob', 'birth', 'birthday', 'geo', 'lat', 'lng', 'lon', 'location', 'token', 'secret', 'key', 'password', 'passwd', 'otp', 'pin', 'card', 'pan', 'cvc', 'cvv', 'iban', 'ssn']::text[])
       AND (
         (jsonb_typeof(e.value) = 'string' AND (e.value #>> '{}') ~ '^[A-Za-z0-9_.:-]{0,128}$')
         OR (jsonb_typeof(e.value) = 'number' AND (e.value #>> '{}') ~ '^-?[0-9]{1,15}$')
         OR jsonb_typeof(e.value) = 'boolean'))
       IS NOT FALSE
     FROM jsonb_each(m) e)
  END
$$;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION audit_meta_ok(jsonb) TO app_user;--> statement-breakpoint
CREATE TABLE "audit_chain_heads" (
	"business_id" uuid PRIMARY KEY NOT NULL,
	"seq" bigint NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "audit_chain_heads_seq_check" CHECK ("audit_chain_heads"."seq" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_chain_heads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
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
	CONSTRAINT "audit_logs_seq_check" CHECK ("audit_logs"."seq" >= 1),
	CONSTRAINT "audit_logs_action_check" CHECK ("audit_logs"."action" ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$' and length("audit_logs"."action") <= 128),
	CONSTRAINT "audit_logs_actor_check" CHECK (("audit_logs"."actor_type" = 'system') = ("audit_logs"."actor_id" is null)),
	CONSTRAINT "audit_logs_subject_type_check" CHECK ("audit_logs"."subject_type" ~ '^[a-z][a-z_]*$' and length("audit_logs"."subject_type") <= 64),
	CONSTRAINT "audit_logs_subject_id_check" CHECK ("audit_logs"."subject_id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "audit_logs_meta_check" CHECK (audit_meta_ok("audit_logs"."meta")),
	CONSTRAINT "audit_logs_hash_check" CHECK ("audit_logs"."hash" ~ '^[0-9a-f]{64}$' and ("audit_logs"."prev_hash" = '' or "audit_logs"."prev_hash" ~ '^[0-9a-f]{64}$'))
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_chain_heads" ADD CONSTRAINT "audit_chain_heads_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "audit_chain_heads" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "audit_logs" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written from here (replay cannot see these; audit.db.test.ts and tenancy-coverage.db.test.ts
-- check them).
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_chain_heads" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A row's hash: SHA-256 over the previous row's hash and a canonical JSON rendering of every
-- column the row records (jsonb renders keys in a fixed order; `at` in UTC with microseconds).
-- The insert trigger and verifyAuditChain() both use it, so the rule lives in one place. `id` is
-- not covered: refer to an entry by (business_id, seq).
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
-- Numbers and chains every new row, whatever the insert supplied. It runs as the table owner
-- (SECURITY DEFINER, fixed search_path, schema-qualified names) because app_user has no grant on
-- audit_chain_heads. It locks the business's head row until the transaction ends, so concurrent
-- writers for one business take turns and each extends the committed head. Under REPEATABLE READ
-- or SERIALIZABLE, a writer whose snapshot missed a newer head fails with 40001 (retry the
-- transaction), never with a fork. RLS still applies to the owner (FORCE), so the head of another
-- business cannot be touched.
CREATE FUNCTION audit_logs_chain() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  head record;
BEGIN
  INSERT INTO public.audit_chain_heads (business_id, seq, hash)
    VALUES (NEW.business_id, 0, '') ON CONFLICT (business_id) DO NOTHING;
  SELECT h.seq, h.hash INTO head FROM public.audit_chain_heads h
   WHERE h.business_id = NEW.business_id FOR UPDATE;
  -- The id is the database's too: a client-chosen id could make an INSERT ... ON CONFLICT DO
  -- NOTHING skip the row after the head had moved on, leaving a permanent gap.
  NEW.id := gen_random_uuid();
  NEW.seq := head.seq + 1;
  NEW.prev_hash := head.hash;
  NEW.at := clock_timestamp();
  NEW.hash := public.audit_log_digest(NEW.prev_hash, NEW.business_id, NEW.seq, NEW.at,
    NEW.actor_type, NEW.actor_id, NEW.action, NEW.subject_type, NEW.subject_id, NEW.meta);
  UPDATE public.audit_chain_heads SET seq = NEW.seq, hash = NEW.hash
   WHERE business_id = NEW.business_id;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER audit_logs_chain BEFORE INSERT ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_chain();--> statement-breakpoint
-- No UPDATE, DELETE or TRUNCATE statement on audit_logs succeeds (GUARDRAILS §4), whoever runs it.
-- Statement-level, so it is refused even when RLS leaves it no rows to touch. The table owner can
-- still disable the triggers: the chain, checked against a head recorded elsewhere, is what shows
-- such a change (ARCHITECTURE §12).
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
-- app_user may read and add entries, nothing else; it has no grant on audit_chain_heads.
GRANT SELECT, INSERT ON "audit_logs" TO app_user;
