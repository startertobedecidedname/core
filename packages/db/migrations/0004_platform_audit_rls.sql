ALTER TABLE "platform_audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "platform_audit_logs_read" ON "platform_audit_logs" AS PERMISSIVE FOR SELECT TO "app_platform" USING (true);--> statement-breakpoint
CREATE POLICY "platform_audit_logs_add" ON "platform_audit_logs" AS PERMISSIVE FOR INSERT TO "app_platform", "app_user" WITH CHECK (true);--> statement-breakpoint
-- Hand-written (replay cannot see it; platform-audit.db.test.ts checks it). Forced, like every
-- audit table: the table owner is held to the policies too.
ALTER TABLE "platform_audit_logs" FORCE ROW LEVEL SECURITY;
