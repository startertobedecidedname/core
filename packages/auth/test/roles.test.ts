// The permission map (ROADMAP P0-10): what each business role may do.
import { schema } from '@platform/db';
import { describe, expect, it } from 'vitest';
import {
  BUSINESS_ROLES,
  can,
  canChangeMember,
  PERMISSION_MAP,
  PERMISSIONS,
  STAFF_ROLES,
  type BusinessRole,
} from '../src/index.js';

describe('business roles', () => {
  it('are owner, manager, cashier, kitchen and driver', () => {
    expect([...BUSINESS_ROLES]).toEqual(['owner', 'manager', 'cashier', 'kitchen', 'driver']);
  });

  it("match the database's business_role enum, in order", () => {
    expect([...BUSINESS_ROLES]).toEqual([...schema.businessRole.enumValues]);
  });

  it('each have an entry in the permission map, and the map names no other role', () => {
    expect(Object.keys(PERMISSION_MAP).sort()).toEqual([...BUSINESS_ROLES].sort());
  });

  it('grant only known permissions', () => {
    for (const [role, granted] of Object.entries(PERMISSION_MAP)) {
      for (const p of granted) expect(PERMISSIONS, `${role}: ${p}`).toContain(p);
    }
  });

  it('cannot be changed at run time: the map, its lists and the lists it is built from are frozen', () => {
    expect(Object.isFrozen(PERMISSION_MAP)).toBe(true);
    for (const role of BUSINESS_ROLES)
      expect(Object.isFrozen(PERMISSION_MAP[role]), role).toBe(true);
    for (const list of [PERMISSIONS, BUSINESS_ROLES, STAFF_ROLES])
      expect(Object.isFrozen(list)).toBe(true);
    expect(() => (PERMISSION_MAP.cashier as string[]).push('billing.manage')).toThrow(TypeError);
    expect(() => {
      (PERMISSION_MAP as Record<string, unknown>).cashier = PERMISSIONS;
    }).toThrow(TypeError);
    expect(can('cashier', 'billing.manage')).toBe(false);
    // The owner's list is its own: not the PERMISSIONS array itself.
    expect(PERMISSION_MAP.owner).not.toBe(PERMISSIONS);
  });
});

describe('can()', () => {
  it('lets the owner do everything', () => {
    for (const p of PERMISSIONS) expect(can('owner', p), p).toBe(true);
  });

  it('lets a manager do everything but the platform billing and the payment provider connection', () => {
    expect(can('manager', 'billing.manage')).toBe(false);
    expect(can('manager', 'payments.connect')).toBe(false);
    for (const p of PERMISSIONS.filter((x) => x !== 'billing.manage' && x !== 'payments.connect')) {
      expect(can('manager', p), p).toBe(true);
    }
  });

  it.each(['cashier', 'kitchen', 'driver'])(
    'refuses a %s billing, payments, members and business settings',
    (role) => {
      for (const p of [
        'billing.manage',
        'payments.connect',
        'payments.refund',
        'members.manage',
        'business.manage',
      ]) {
        expect(can(role, p), `${role}: ${p}`).toBe(false);
      }
    },
  );

  it('lets the members who take cash record it, and nobody else; it is not a payments permission', () => {
    // GUARDRAILS §1.4: a cash or bank-transfer order becomes paid only when an authenticated
    // business user marks it paid: the cashier at the counter, the driver who collected it.
    for (const role of ['owner', 'manager', 'cashier', 'driver']) {
      expect(can(role, 'orders.mark_paid'), role).toBe(true);
    }
    expect(can('kitchen', 'orders.mark_paid')).toBe(false);
    expect((PERMISSIONS as readonly string[]).filter((p) => p.startsWith('payments.'))).toEqual([
      'payments.connect',
      'payments.refund',
    ]);
  });

  it('keeps kitchen members to the kitchen display, without the order list', () => {
    expect(PERMISSION_MAP.kitchen).toEqual(['kitchen.work']);
  });

  it('lets the owner and managers dispatch deliveries, and no one else', () => {
    for (const role of ['owner', 'manager'])
      expect(can(role, 'deliveries.dispatch'), role).toBe(true);
    for (const role of ['cashier', 'kitchen', 'driver']) {
      expect(can(role, 'deliveries.dispatch'), role).toBe(false);
    }
  });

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

  it('refuses a value that is not a string, even one that turns into a granted name', () => {
    const disguised = { toString: () => 'owner' };
    expect(can(['owner'], 'billing.manage')).toBe(false);
    expect(can(disguised, 'billing.manage')).toBe(false);
    expect(can('owner', ['billing.manage'])).toBe(false);
    expect(can('owner', { toString: () => 'billing.manage' })).toBe(false);
    expect(can(undefined, undefined)).toBe(false);
    expect(can(null, 'orders.view')).toBe(false);
  });
});

describe('canChangeMember()', () => {
  const OTHERS: (BusinessRole | null)[] = [null, ...BUSINESS_ROLES];

  it('lets the owner add, change and remove any role', () => {
    for (const from of OTHERS) {
      for (const to of OTHERS) {
        if (from === null && to === null) continue;
        expect(canChangeMember('owner', from, to), `${String(from)} -> ${String(to)}`).toBe(true);
      }
    }
  });

  it('lets a manager add, change and remove cashiers, kitchen members and drivers', () => {
    for (const from of [null, ...STAFF_ROLES]) {
      for (const to of [null, ...STAFF_ROLES]) {
        if (from === null && to === null) continue;
        expect(canChangeMember('manager', from, to), `${String(from)} -> ${String(to)}`).toBe(true);
      }
    }
  });

  it('never lets a manager make an owner or a manager, or touch one: no self-promotion', () => {
    for (const high of ['owner', 'manager'] as const) {
      for (const other of OTHERS) {
        expect(canChangeMember('manager', other, high), `${String(other)} -> ${high}`).toBe(false);
        expect(canChangeMember('manager', high, other), `${high} -> ${String(other)}`).toBe(false);
      }
    }
  });

  it.each(['cashier', 'kitchen', 'driver', 'staff', undefined])(
    'refuses any change by a %s',
    (actor) => {
      expect(canChangeMember(actor, null, 'cashier')).toBe(false);
      expect(canChangeMember(actor, 'driver', null)).toBe(false);
    },
  );

  it('refuses an unknown role, a disguised value and a change from nothing to nothing', () => {
    expect(canChangeMember('owner', null, 'staff')).toBe(false);
    expect(canChangeMember('owner', 'staff', 'cashier')).toBe(false);
    expect(canChangeMember('owner', null, { toString: () => 'owner' })).toBe(false);
    expect(canChangeMember('owner', undefined, 'cashier')).toBe(false);
    expect(canChangeMember('owner', null, null)).toBe(false);
    expect(canChangeMember({ toString: () => 'owner' }, null, 'manager')).toBe(false);
  });
});
