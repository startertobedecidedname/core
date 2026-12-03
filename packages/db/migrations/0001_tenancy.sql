CREATE TYPE "public"."business_role" AS ENUM('owner', 'manager', 'staff');--> statement-breakpoint
CREATE TYPE "public"."business_status" AS ENUM('inactive', 'active', 'held', 'suspended', 'closed');--> statement-breakpoint
CREATE TABLE "businesses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"country" char(2) NOT NULL,
	"currency" char(3) NOT NULL,
	"timezone" text NOT NULL,
	"locale" text NOT NULL,
	"status" "business_status" DEFAULT 'inactive' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "businesses_name_not_blank" CHECK (char_length(btrim(name)) between 1 and 200),
	CONSTRAINT "businesses_country_format" CHECK (country ~ '^[A-Z]{2}$'),
	CONSTRAINT "businesses_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "businesses_timezone_not_blank" CHECK (char_length(timezone) between 1 and 64),
	CONSTRAINT "businesses_locale_format" CHECK (locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$' and char_length(locale) <= 35)
);
--> statement-breakpoint
ALTER TABLE "businesses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "business_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_business_user_key" UNIQUE("business_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "businesses" AS PERMISSIVE FOR ALL TO public USING (id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "memberships" AS PERMISSIVE FOR ALL TO public USING (business_id = nullif(current_setting('app.business_id', true), '')::uuid) WITH CHECK (business_id = nullif(current_setting('app.business_id', true), '')::uuid);--> statement-breakpoint
-- Hand-written from here (replay cannot see these; tenancy-coverage.db.test.ts checks them).
-- FORCE: the tables are owned by app_owner, and a table owner bypasses RLS unless it is forced.
ALTER TABLE "businesses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- app_user gets what the repositories need, nothing more: no DELETE on businesses (closing a
-- business is a status), no UPDATE of an id or a tenant column, and never TRUNCATE (it ignores RLS).
-- A business may not change its own status (holds, suspensions and activation belong to signup and
-- risk review), currency or country: those flows get their own reviewed paths.
GRANT SELECT, INSERT ON "businesses" TO app_user;--> statement-breakpoint
GRANT UPDATE ("name", "timezone", "locale") ON "businesses" TO app_user;--> statement-breakpoint
-- Every business starts inactive, whoever inserts it. (A column-level INSERT grant cannot do this:
-- the ORM names every column in an insert, defaults included.)
CREATE FUNCTION businesses_start_inactive() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'inactive' THEN
    RAISE EXCEPTION 'new businesses start inactive' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER businesses_start_inactive BEFORE INSERT ON "businesses"
  FOR EACH ROW EXECUTE FUNCTION businesses_start_inactive();--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "memberships" TO app_user;--> statement-breakpoint
GRANT UPDATE ("role") ON "memberships" TO app_user;