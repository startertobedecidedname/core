// The Drizzle schema definition. Every table is declared here (or re-exported from a file in this
// folder) and created by a SQL migration in ../../migrations. The migration-replay gate fails when
// the two disagree. Every table is also registered in ../tenancy/registry.ts as a tenant table or a
// global one (tenancy-coverage.db.test.ts).
export { jobOutbox, workerHeartbeats } from './jobs.js';
export { consentRecords, notificationLog, notifications } from './notify.js';
export { businessRole, businessStatus, businesses, memberships } from './tenancy.js';
export {
  auditActorType,
  auditChainHeads,
  auditLogs,
  platformAuditChainHead,
  platformAuditLogs,
} from './audit.js';
export { vaultSecrets } from './vault.js';
