// The permission map (ROADMAP P0-10): what each business role may do.
import { describe, expect, it } from 'vitest';
import { BUSINESS_ROLES, can, PERMISSION_MAP, PERMISSIONS } from '../src/index.js';

describe('business roles', () => {
  it('are owner, manager, cashier, kitchen and driver (product-lead ruling)', () => {
    expect([...BUSINESS_ROLES]).toEqual(['owner', 'manager', 'cashier', 'kitchen', 'driver']);
  });

  it('each have an entry in the permission map, and the map names no other role', () => {
    expect(Object.keys(PERMISSION_MAP).sort()).toEqual([...BUSINESS_ROLES].sort());
  });

  it('grant only known permissions', () => {
    for (const [role, granted] of Object.entries(PERMISSION_MAP)) {
      for (const p of granted) expect(PERMISSIONS, `${role}: ${p}`).toContain(p);
    }
  });
});

describe('can()', () => {
  it('lets the owner do everything', () => {
    for (const p of PERMISSIONS) expect(can('owner', p), p).toBe(true);
  });

  it('lets a manager do everything but the platform billing', () => {
    expect(can('manager', 'billing.manage')).toBe(false);
    for (const p of PERMISSIONS.filter((x) => x !== 'billing.manage')) {
      expect(can('manager', p), p).toBe(true);
    }
  });

  it.each(['cashier', 'kitchen', 'driver'])(
    'refuses a %s billing, payments, members and business settings',
    (role) => {
      for (const p of ['billing.manage', 'payments.manage', 'members.manage', 'business.manage']) {
        expect(can(role, p), `${role}: ${p}`).toBe(false);
      }
    },
  );

  it('gives a cashier orders, a kitchen member the kitchen, a driver deliveries', () => {
    expect(can('cashier', 'orders.manage')).toBe(true);
    expect(can('cashier', 'kitchen.work')).toBe(false);
    expect(can('kitchen', 'kitchen.work')).toBe(true);
    expect(can('kitchen', 'orders.manage')).toBe(false);
    expect(can('driver', 'deliveries.work')).toBe(true);
    expect(can('driver', 'orders.view')).toBe(false);
  });

  it('refuses an unknown role or permission, and names inherited from Object', () => {
    expect(can('staff', 'orders.view')).toBe(false);
    expect(can('admin', 'billing.manage')).toBe(false);
    expect(can('owner', 'everything')).toBe(false);
    expect(can('constructor', 'orders.view')).toBe(false);
    expect(can('__proto__', 'orders.view')).toBe(false);
    expect(can('owner', 'toString')).toBe(false);
  });
});
