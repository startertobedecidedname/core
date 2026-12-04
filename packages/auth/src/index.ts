// Auth wrapper, roles and permission checks (ROADMAP P0-10). Sign-in (Better Auth) is mounted by
// the API through this package; this module holds the business roles and the permission map.
export {
  BUSINESS_ROLES,
  can,
  canChangeMember,
  PERMISSION_MAP,
  PERMISSIONS,
  STAFF_ROLES,
  type BusinessRole,
  type Permission,
} from './roles.js';
