// Business roles and the permission map (ROADMAP P0-10, product-lead ruling 2026-12-03): the one
// place that decides what a member of a business may do. Route guards and repositories ask
// `can(role, permission)`; nothing else compares role names.
//
// The defaults below are a proposal for the product lead to confirm (listed in the P0-10 PR).
// Billing, payments and the payments connection stay with the owner and managers: no cashier,
// kitchen or driver permission reaches them.
import { schema } from '@platform/db';

/** The roles a member of a business can hold, in the database's order (business_role). */
export const BUSINESS_ROLES = schema.businessRole.enumValues;
export type BusinessRole = (typeof BUSINESS_ROLES)[number];

/** Everything a business member can be allowed to do. */
export const PERMISSIONS = [
  /** Business details, opening hours, settings. */
  'business.manage',
  /** Add and remove members, change their roles. */
  'members.manage',
  /** The platform subscription and fee invoices. */
  'billing.manage',
  /** The business's payment provider connection, refunds, payouts. */
  'payments.manage',
  /** The catalogue: items, prices, availability. */
  'catalogue.manage',
  /** See orders and bookings. */
  'orders.view',
  /** Take and change orders and bookings at the counter. */
  'orders.manage',
  /** The kitchen display: tickets and their status. */
  'kitchen.work',
  /** Deliveries assigned to the member. */
  'deliveries.work',
  /** Reports and exports. */
  'reports.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

/** Role → permissions. Every role is listed; a permission not listed is refused. */
export const PERMISSION_MAP: Readonly<Record<BusinessRole, readonly Permission[]>> = {
  owner: ALL,
  manager: ALL.filter((p) => p !== 'billing.manage'),
  cashier: ['orders.view', 'orders.manage'],
  kitchen: ['orders.view', 'kitchen.work'],
  driver: ['deliveries.work'],
};

/** Whether `role` may do `permission`. An unknown role or permission is refused. */
export function can(role: string, permission: string): boolean {
  const granted = Object.hasOwn(PERMISSION_MAP, role)
    ? PERMISSION_MAP[role as BusinessRole]
    : undefined;
  return granted !== undefined && (granted as readonly string[]).includes(permission);
}
