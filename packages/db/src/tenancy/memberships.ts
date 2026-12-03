// Repository: memberships (a user's role in a business). RLS limits every query to the context's
// business; the queries also filter on it explicitly.
import { and, asc, eq } from 'drizzle-orm';
import { memberships } from '../schema/tenancy.js';
import { assertUuid, type TenantContext } from './context.js';
import { InvalidInputError } from './validate.js';

export type Membership = typeof memberships.$inferSelect;
export type BusinessRole = Membership['role'];

const ROLES: readonly BusinessRole[] = memberships.role.enumValues;

function checkRole(role: BusinessRole): BusinessRole {
  if (!ROLES.includes(role)) throw new InvalidInputError('role');
  return role;
}

const inContext = (ctx: TenantContext, id: string) =>
  and(eq(memberships.id, assertUuid(id)), eq(memberships.businessId, ctx.businessId));

export function listMemberships(ctx: TenantContext): Promise<Membership[]> {
  return ctx.tx
    .select()
    .from(memberships)
    .where(eq(memberships.businessId, ctx.businessId))
    .orderBy(asc(memberships.createdAt), asc(memberships.id));
}

export async function getMembership(
  ctx: TenantContext,
  id: string,
): Promise<Membership | undefined> {
  const [row] = await ctx.tx.select().from(memberships).where(inContext(ctx, id));
  return row;
}

/** Adds a member to the context's business. */
export async function addMembership(
  ctx: TenantContext,
  input: { userId: string; role: BusinessRole },
): Promise<Membership> {
  const [row] = await ctx.tx
    .insert(memberships)
    .values({
      businessId: ctx.businessId,
      userId: assertUuid(input.userId, 'userId'),
      role: checkRole(input.role),
    })
    .returning();
  if (row === undefined) throw new Error('addMembership: no row returned');
  return row;
}

export async function updateMembershipRole(
  ctx: TenantContext,
  id: string,
  role: BusinessRole,
): Promise<Membership | undefined> {
  const [row] = await ctx.tx
    .update(memberships)
    .set({ role: checkRole(role) })
    .where(inContext(ctx, id))
    .returning();
  return row;
}

/** True when the membership existed in the context's business and was removed. */
export async function removeMembership(ctx: TenantContext, id: string): Promise<boolean> {
  const rows = await ctx.tx
    .delete(memberships)
    .where(inContext(ctx, id))
    .returning({ id: memberships.id });
  return rows.length > 0;
}
