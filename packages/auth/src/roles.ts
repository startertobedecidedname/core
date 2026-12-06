// Business roles and the permission map (ROADMAP P0-10): the one place that decides what a member
// of a business may do. Route guards and repositories ask `can(role, permission)` and
// `canChangeMember(...)`; nothing else compares role names. No I/O: safe to import anywhere.
//
// The defaults below are a proposal for the product lead to confirm (listed in the P0-10 PR). They
// start safe: the payment provider connection, payouts and the platform billing stay with the owner;
// no cashier, kitchen or driver permission reaches billing, payments or members. Rule for later
// permissions: anything that could take over the business (the owner's contact or recovery
// details, where money is paid out, refund limits) is owner-only, never under `business.manage`.

/**
 * The roles a member of a business can hold, in the database's order. The database's
 * business_role enum must match (packages/auth's tests compare them).
 */
export const BUSINESS_ROLES = Object.freeze([
  'owner',
  'manager',
  'cashier',
  'kitchen',
  'driver',
] as const);
export type BusinessRole = (typeof BUSINESS_ROLES)[number];

/** The roles a manager may give, change or take away. */
export const STAFF_ROLES: readonly BusinessRole[] = Object.freeze(['cashier', 'kitchen', 'driver']);

/** Everything a business member can be allowed to do. */
export const PERMISSIONS = Object.freeze([
  /** Business details, opening hours, settings. */
  'business.manage',
  /** Add and remove members, change their roles (within canChangeMember). */
  'members.manage',
  /** The platform subscription and fee invoices. */
  'billing.manage',
  /** The business's payment provider connection and payouts. */
  'payments.connect',
  /** Refund a customer's payment. */
  'payments.refund',
  /** The catalogue: items, prices, availability. */
  'catalogue.manage',
  /** See orders and bookings. */
  'orders.view',
  /** Take and change orders and bookings at the counter. */
  'orders.manage',
  /**
   * Mark a cash or bank-transfer order paid (GUARDRAILS §1.4): whoever took the money, at the
   * counter or at the door. Not a `payments.*` permission: it moves no money and needs no provider.
   */
  'orders.mark_paid',
  /** The kitchen display: tickets and their status. */
  'kitchen.work',
  /** Deliveries assigned to the member. */
  'deliveries.work',
  /** The dispatch board: assign and batch deliveries. */
  'deliveries.dispatch',
  /** Reports and exports. */
  'reports.view',
] as const);
export type Permission = (typeof PERMISSIONS)[number];

const OWNER_ONLY: readonly Permission[] = ['billing.manage', 'payments.connect'];

const grants = (list: readonly Permission[]): readonly Permission[] => Object.freeze([...list]);

/** Role → permissions. Every role is listed; a permission not listed is refused. Frozen. */
export const PERMISSION_MAP: Readonly<Record<BusinessRole, readonly Permission[]>> = Object.freeze({
  owner: grants(PERMISSIONS),
  manager: grants(PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p))),
  cashier: grants(['orders.view', 'orders.manage', 'orders.mark_paid']),
  // The kitchen display only: its tickets carry what to make, never the customer's contact details,
  // so a kitchen member gets no order list (GUARDRAILS §3.1).
  kitchen: grants(['kitchen.work']),
  driver: grants(['deliveries.work', 'orders.mark_paid']),
});

function isRole(value: unknown): value is BusinessRole {
  return typeof value === 'string' && Object.hasOwn(PERMISSION_MAP, value);
}

/** Whether `role` may do `permission`. An unknown role or permission, or a non-string, is refused. */
export function can(role: unknown, permission: unknown): boolean {
  if (!isRole(role) || typeof permission !== 'string') return false;
  return (PERMISSION_MAP[role] as readonly string[]).includes(permission);
}

/**
 * Whether a member in `actorRole` may change another membership from `from` to `to`: `from` null
 * adds a member, `to` null removes one. The owner may make any change; a manager only among
 * cashier, kitchen and driver, so a manager can neither make anyone (themselves included) an owner
 * or a manager, nor change or remove an owner or another manager. Keeping at least one owner is the
 * membership repository's rule (P0-10 part 2), not this one.
 */
export function canChangeMember(actorRole: unknown, from: unknown, to: unknown): boolean {
  if (!can(actorRole, 'members.manage')) return false;
  if ((from !== null && !isRole(from)) || (to !== null && !isRole(to))) return false;
  if (from === null && to === null) return false;
  if (actorRole === 'owner') return true;
  const staff = STAFF_ROLES as readonly unknown[];
  return (from === null || staff.includes(from)) && (to === null || staff.includes(to));
}
