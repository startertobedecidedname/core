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
-- TRUNCATE (it ignores RLS).
GRANT SELECT, INSERT ON "vault_secrets" TO app_user;--> statement-breakpoint
GRANT UPDATE ("ciphertext", "nonce", "wrapped_key", "kek_id", "version", "last4", "created_at", "rotated_at") ON "vault_secrets" TO app_user;
