// Tenancy: withBusiness(), the table registry, and the tenant repositories.
export {
  assertUuid,
  TENANCY_SETTINGS_PRESENT_SQL,
  withBusiness,
  type Database,
  type TenantContext,
} from './context.js';
export {
  outboxTotals,
  scanPendingOutbox,
  type OutboxTotals,
  type PendingOutbox,
} from './outbox-scan.js';
export { GLOBAL_TABLES, TENANT_TABLES } from './registry.js';
export { InvalidInputError } from './validate.js';
export * from './repositories.js';
