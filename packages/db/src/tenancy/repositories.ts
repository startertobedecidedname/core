// Every tenant repository function, in one module. The isolation kit's repository matrix is checked
// against this module's exports (tenancy-isolation.db.test.ts), so a new repository function that
// is not in the matrix fails the suite.
export {
  createBusiness,
  getBusiness,
  updateBusiness,
  type Business,
  type BusinessPatch,
  type BusinessStatus,
  type NewBusiness,
} from './businesses.js';
export {
  addMembership,
  getMembership,
  listMemberships,
  removeMembership,
  updateMembershipRole,
  type BusinessRole,
  type Membership,
} from './memberships.js';
export {
  audit,
  listAuditLog,
  verifyAuditChain,
  type AuditChainResult,
  type AuditEntry,
  type AuditLogEntry,
} from '../audit/index.js';
export {
  listBusinessSettingHistory,
  readSetting,
  writeBusinessSetting,
  type SettingActor,
  type SettingChange,
  type SettingKey,
  type SettingValue,
  type SettingVersion,
} from '../settings/index.js';
