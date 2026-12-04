CREATE TABLE "business_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"key" text NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"value" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_settings_business_key_version_key" UNIQUE("business_id","key","version"),
	CONSTRAINT "business_settings_key_check" CHECK ("business_settings"."key" ~ '^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$' and length("business_settings"."key") <= 64),
	CONSTRAINT "business_settings_version_check" CHECK ("business_settings"."version" >= 1),
	CONSTRAINT "business_settings_value_check" CHECK (value is null or (jsonb_typeof(value) in ('number', 'string', 'boolean', 'array') and octet_length(value::text) <= 1024))
);
--> statement-breakpoint
ALTER TABLE "business_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"value" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settings_key_version_key" UNIQUE("key","version"),
	CONSTRAINT "platform_settings_key_check" CHECK ("platform_settings"."key" ~ '^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$' and length("platform_settings"."key") <= 64),
	CONSTRAINT "platform_settings_version_check" CHECK ("platform_settings"."version" >= 1),
	CONSTRAINT "platform_settings_value_check" CHECK (value is null or (jsonb_typeof(value) in ('number', 'string', 'boolean', 'array') and octet_length(value::text) <= 1024))
);
--> statement-breakpoint
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "business_settings" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written from here (replay cannot see these; settings.db.test.ts and
-- tenancy-coverage.db.test.ts check them).
-- FORCE: the table owner is held to the tenant policy too.
ALTER TABLE "business_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- Each key's versions are numbered 1, 2, 3, ... by the database, whatever the insert supplied, and
-- stamped with the database's time. Two writers of one key at once both take the same number, and
-- the unique key refuses the second when the first commits: a change is never lost silently.
-- The functions run as the caller (no SECURITY DEFINER): under RLS a business's count sees only its
-- own rows, which is the scope the version is numbered in.
CREATE FUNCTION platform_settings_version() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  SELECT coalesce(max(s.version), 0) + 1 INTO NEW.version
    FROM public.platform_settings s WHERE s.key = NEW.key;
  NEW.created_at := pg_catalog.now();
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER platform_settings_version BEFORE INSERT ON "platform_settings"
  FOR EACH ROW EXECUTE FUNCTION platform_settings_version();--> statement-breakpoint
CREATE FUNCTION business_settings_version() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  SELECT coalesce(max(s.version), 0) + 1 INTO NEW.version
    FROM public.business_settings s WHERE s.business_id = NEW.business_id AND s.key = NEW.key;
  NEW.created_at := pg_catalog.now();
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER business_settings_version BEFORE INSERT ON "business_settings"
  FOR EACH ROW EXECUTE FUNCTION business_settings_version();--> statement-breakpoint
-- Append-only (GUARDRAILS §4: corrections are new rows): UPDATE, DELETE and TRUNCATE are refused,
-- whoever runs them. No role is granted them either.
CREATE FUNCTION settings_append_only() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is refused', TG_TABLE_NAME, TG_OP;
END
$$;--> statement-breakpoint
CREATE TRIGGER platform_settings_no_update_or_delete BEFORE UPDATE OR DELETE ON "platform_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION settings_append_only();--> statement-breakpoint
CREATE TRIGGER platform_settings_no_truncate BEFORE TRUNCATE ON "platform_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION settings_append_only();--> statement-breakpoint
CREATE TRIGGER business_settings_no_update_or_delete BEFORE UPDATE OR DELETE ON "business_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION settings_append_only();--> statement-breakpoint
CREATE TRIGGER business_settings_no_truncate BEFORE TRUNCATE ON "business_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION settings_append_only();--> statement-breakpoint
-- Platform values: the API (app_user) reads them, for example the fee rate in a quote; only
-- app_platform, the role of platform jobs and staff tooling, adds a version (and its platform audit
-- entry, which it may add too).
GRANT SELECT ON "platform_settings" TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON "platform_settings" TO app_platform;--> statement-breakpoint
-- Business overrides: read and added under the business's own context, with the business audit
-- entry that only app_user may add.
GRANT SELECT, INSERT ON "business_settings" TO app_user;
