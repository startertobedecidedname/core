// Drizzle schema, SQL migrations, database roles and tenancy (withBusiness, the table registry and
// the tenant repositories). Test harness and isolation kit: '@platform/db/testing'.
export * as schema from './schema/index.js';
export { DB_ROLES, roleUrl, type DbRole } from './roles.js';
export { MIGRATIONS_FOLDER, runMigrations } from './migrate.js';
export { closePool, createPool } from './pool.js';
export * from './tenancy/index.js';
export { databaseRoleViolations, pingDatabase } from './boot.js';
// The platform audit log: global, not a tenant repository (no business context).
export {
  META_KEYS,
  listPlatformAuditLog,
  platformAudit,
  verifyPlatformAuditChain,
  type PlatformAuditLogEntry,
  type PlatformAuditWriter,
} from './audit/index.js';
// Platform settings: the platform-level reads, writes and history (no business context). The
// business-level ones are tenant repositories (above).
export {
  SettingConflictError,
  SettingNotOverridableError,
  SettingRuleError,
  SettingValueError,
  UnknownSettingError,
  listPlatformSettingHistory,
  readPlatformSetting,
  writePlatformSetting,
} from './settings/index.js';
