CREATE TABLE "platform_audit_chain_head" (
	"chain" text PRIMARY KEY NOT NULL,
	"seq" bigint NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "platform_audit_chain_head_chain_check" CHECK ("platform_audit_chain_head"."chain" = 'platform'),
	CONSTRAINT "platform_audit_chain_head_seq_check" CHECK ("platform_audit_chain_head"."seq" >= 0)
);
--> statement-breakpoint
CREATE TABLE "platform_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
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
	CONSTRAINT "platform_audit_logs_seq_key" UNIQUE("seq"),
	CONSTRAINT "platform_audit_logs_seq_check" CHECK ("platform_audit_logs"."seq" >= 1),
	CONSTRAINT "platform_audit_logs_action_check" CHECK ("platform_audit_logs"."action" ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$' and length("platform_audit_logs"."action") <= 128),
	CONSTRAINT "platform_audit_logs_actor_check" CHECK (("platform_audit_logs"."actor_type" = 'system') = ("platform_audit_logs"."actor_id" is null)),
	CONSTRAINT "platform_audit_logs_subject_type_check" CHECK ("platform_audit_logs"."subject_type" ~ '^[a-z][a-z_]*$' and length("platform_audit_logs"."subject_type") <= 64),
	CONSTRAINT "platform_audit_logs_subject_id_check" CHECK ("platform_audit_logs"."subject_id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "platform_audit_logs_meta_check" CHECK (audit_meta_ok("platform_audit_logs"."meta")),
	CONSTRAINT "platform_audit_logs_hash_check" CHECK ("platform_audit_logs"."hash" ~ '^[0-9a-f]{64}$' and ("platform_audit_logs"."prev_hash" = '' or "platform_audit_logs"."prev_hash" ~ '^[0-9a-f]{64}$'))
);--> statement-breakpoint
-- Hand-written from here (replay cannot see these; platform-audit.db.test.ts checks them).
-- A platform row's hash: SHA-256 over the previous row's hash and a canonical JSON rendering of
-- every column the row records. The "chain" key keeps a platform row's hash apart from any
-- business row's (audit_log_digest), so a row cannot be moved between the two kinds of chain.
CREATE FUNCTION platform_audit_log_digest(
  p_prev_hash text, p_seq bigint, p_at timestamptz, p_actor_type audit_actor_type, p_actor_id uuid,
  p_action text, p_subject_type text, p_subject_id text, p_meta jsonb
) RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(p_prev_hash || '|' || jsonb_build_object(
    'chain', 'platform',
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
GRANT EXECUTE ON FUNCTION platform_audit_log_digest(text, bigint, timestamptz, audit_actor_type, uuid, text, text, text, jsonb) TO app_platform;--> statement-breakpoint
-- The meta check runs with the inserting role's privileges.
GRANT EXECUTE ON FUNCTION audit_meta_ok(jsonb) TO app_platform;--> statement-breakpoint
-- Numbers and chains every new platform row, whatever the insert supplied, as the table owner
-- (SECURITY DEFINER, fixed search_path, schema-qualified names): no application role has a grant on
-- the head. The head row stays locked until the transaction ends, so writers take turns; under
-- REPEATABLE READ or SERIALIZABLE a writer whose snapshot missed a newer head fails with 40001.
CREATE FUNCTION platform_audit_logs_chain() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  head record;
BEGIN
  INSERT INTO public.platform_audit_chain_head (chain, seq, hash)
    VALUES ('platform', 0, '') ON CONFLICT (chain) DO NOTHING;
  SELECT h.seq, h.hash INTO head FROM public.platform_audit_chain_head h
   WHERE h.chain = 'platform' FOR UPDATE;
  -- The id is the database's too: a client-chosen id could make an INSERT ... ON CONFLICT DO
  -- NOTHING skip the row after the head had moved on, leaving a permanent gap.
  NEW.id := gen_random_uuid();
  NEW.seq := head.seq + 1;
  NEW.prev_hash := head.hash;
  NEW.at := clock_timestamp();
  NEW.hash := public.platform_audit_log_digest(NEW.prev_hash, NEW.seq, NEW.at, NEW.actor_type,
    NEW.actor_id, NEW.action, NEW.subject_type, NEW.subject_id, NEW.meta);
  UPDATE public.platform_audit_chain_head SET seq = NEW.seq, hash = NEW.hash
   WHERE chain = 'platform';
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER platform_audit_logs_chain BEFORE INSERT ON "platform_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION platform_audit_logs_chain();--> statement-breakpoint
-- No UPDATE, DELETE or TRUNCATE statement on platform_audit_logs succeeds, whoever runs it
-- (GUARDRAILS §4). Statement-level, so it is refused even when no row would be touched.
CREATE FUNCTION platform_audit_logs_append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'platform_audit_logs is append-only: % is refused', TG_OP;
END
$$;--> statement-breakpoint
CREATE TRIGGER platform_audit_logs_no_update_or_delete BEFORE UPDATE OR DELETE ON "platform_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION platform_audit_logs_append_only();--> statement-breakpoint
CREATE TRIGGER platform_audit_logs_no_truncate BEFORE TRUNCATE ON "platform_audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION platform_audit_logs_append_only();--> statement-breakpoint
-- app_user may only add entries: no SELECT, so no business request can read platform events.
-- app_platform may read and add. No role has any grant on the head.
GRANT INSERT ON "platform_audit_logs" TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON "platform_audit_logs" TO app_platform;
