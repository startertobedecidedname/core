CREATE TABLE "vault_secrets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"purpose" text NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"nonce" "bytea" NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"kek_id" text NOT NULL,
	"version" integer NOT NULL,
	"last4" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	CONSTRAINT "vault_secrets_business_provider_purpose_key" UNIQUE("business_id","provider","purpose"),
	CONSTRAINT "vault_secrets_provider_check" CHECK ("vault_secrets"."provider" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "vault_secrets_purpose_check" CHECK ("vault_secrets"."purpose" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "vault_secrets_ciphertext_check" CHECK (octet_length("vault_secrets"."ciphertext") between 17 and 16400),
	CONSTRAINT "vault_secrets_nonce_check" CHECK (octet_length("vault_secrets"."nonce") = 12),
	CONSTRAINT "vault_secrets_wrapped_key_check" CHECK (octet_length("vault_secrets"."wrapped_key") between 1 and 6144),
	CONSTRAINT "vault_secrets_kek_id_check" CHECK (char_length("vault_secrets"."kek_id") between 1 and 2048),
	CONSTRAINT "vault_secrets_version_check" CHECK ("vault_secrets"."version" >= 1),
	CONSTRAINT "vault_secrets_last4_check" CHECK ("vault_secrets"."last4" is null or char_length("vault_secrets"."last4") between 1 and 4)
);
--> statement-breakpoint
ALTER TABLE "vault_secrets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "vault_secrets" ADD CONSTRAINT "vault_secrets_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "vault_secrets" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written from here (replay cannot see these; tenancy-coverage.db.test.ts and the vault's own
-- database tests check them).
-- FORCE: the table is owned by app_owner, and a table owner bypasses RLS unless it is forced.
ALTER TABLE "vault_secrets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- app_user gets what packages/vault needs and nothing more: read, add, replace a secret in place
-- (a new version: new ciphertext, nonce, data key and last 4) and re-wrap a data key under a new
-- KEK (rotation). No DELETE, no UPDATE of the id, business, provider or purpose, and never
-- TRUNCATE (it ignores RLS). The id and the times are the database's: app_user can write neither.
GRANT SELECT ON "vault_secrets" TO app_user;--> statement-breakpoint
GRANT INSERT ("business_id", "provider", "purpose", "ciphertext", "nonce", "wrapped_key", "kek_id", "version", "last4") ON "vault_secrets" TO app_user;--> statement-breakpoint
GRANT UPDATE ("ciphertext", "nonce", "wrapped_key", "kek_id", "version", "last4") ON "vault_secrets" TO app_user;--> statement-breakpoint
-- A row only moves forward, so an old secret (one replaced because it leaked) can never be put
-- back, even by a writer holding a copy of its old row:
-- - a new row starts at version 1;
-- - a new ciphertext or nonce is a replacement: it takes exactly the next version (the AAD binds
--   the version, so an old ciphertext under a new version does not open);
-- - anything else is a re-wrap or nothing: the version and the last 4 stay as they are.
-- The times are set here: created_at when the secret is stored, rotated_at when a re-wrap changes
-- its data key's wrapping. Whoever runs the statement, so the vault's own writes too.
CREATE FUNCTION vault_secrets_move_forward() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 THEN
      RAISE EXCEPTION 'vault_secrets: a new secret starts at version 1' USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
    NEW.rotated_at := NULL;
  ELSIF NEW.ciphertext IS DISTINCT FROM OLD.ciphertext OR NEW.nonce IS DISTINCT FROM OLD.nonce THEN
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'vault_secrets: a replacement takes the next version' USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := now();
    NEW.rotated_at := NULL;
  ELSE
    IF NEW.version <> OLD.version OR NEW.last4 IS DISTINCT FROM OLD.last4 THEN
      RAISE EXCEPTION 'vault_secrets: a re-wrap keeps the version and the last 4' USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := OLD.created_at;
    NEW.rotated_at := CASE
      WHEN NEW.wrapped_key IS DISTINCT FROM OLD.wrapped_key OR NEW.kek_id IS DISTINCT FROM OLD.kek_id
        THEN now() ELSE OLD.rotated_at END;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER vault_secrets_move_forward BEFORE INSERT OR UPDATE ON "vault_secrets"
  FOR EACH ROW EXECUTE FUNCTION vault_secrets_move_forward();
