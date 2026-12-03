// Repository: businesses (the tenant root). RLS limits every query to the context's business; the
// queries also filter on it explicitly, so a missing policy would not by itself expose a row.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { businesses } from '../schema/tenancy.js';
import { assertUuid, withBusiness, type Database, type TenantContext } from './context.js';
import {
  checkCountry,
  checkCurrency,
  checkLocale,
  checkName,
  checkTimezone,
  InvalidInputError,
} from './validate.js';

export type Business = typeof businesses.$inferSelect;
export type BusinessStatus = Business['status'];

export interface NewBusiness {
  name: string;
  country: string;
  currency: string;
  timezone: string;
  locale: string;
}

export type BusinessPatch = Partial<NewBusiness & { status: BusinessStatus }>;

const STATUSES: readonly BusinessStatus[] = businesses.status.enumValues;

/**
 * Creates a business under a new id, inside its own tenant context (the policy accepts a row only
 * when its id is the context). New businesses are `inactive`.
 */
export async function createBusiness(db: Database, input: NewBusiness): Promise<Business> {
  const values = {
    id: randomUUID(),
    name: checkName(input.name),
    country: checkCountry(input.country),
    currency: checkCurrency(input.currency),
    timezone: checkTimezone(input.timezone),
    locale: checkLocale(input.locale),
  };
  const [row] = await withBusiness(db, values.id, (ctx) =>
    ctx.tx.insert(businesses).values(values).returning(),
  );
  if (row === undefined) throw new Error('createBusiness: no row returned');
  return row;
}

/** The business `id`, or undefined unless it is the context's business. */
export async function getBusiness(ctx: TenantContext, id: string): Promise<Business | undefined> {
  const [row] = await ctx.tx
    .select()
    .from(businesses)
    .where(and(eq(businesses.id, assertUuid(id)), eq(businesses.id, ctx.businessId)));
  return row;
}

/** Updates the business `id`; undefined unless it is the context's business. */
export async function updateBusiness(
  ctx: TenantContext,
  id: string,
  patch: BusinessPatch,
): Promise<Business | undefined> {
  const set: Partial<Omit<Business, 'id' | 'createdAt'>> = {};
  if (patch.name !== undefined) set.name = checkName(patch.name);
  if (patch.country !== undefined) set.country = checkCountry(patch.country);
  if (patch.currency !== undefined) set.currency = checkCurrency(patch.currency);
  if (patch.timezone !== undefined) set.timezone = checkTimezone(patch.timezone);
  if (patch.locale !== undefined) set.locale = checkLocale(patch.locale);
  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) throw new InvalidInputError('status');
    set.status = patch.status;
  }
  const where = and(eq(businesses.id, assertUuid(id)), eq(businesses.id, ctx.businessId));
  if (Object.keys(set).length === 0) {
    const [row] = await ctx.tx.select().from(businesses).where(where);
    return row;
  }
  const [row] = await ctx.tx.update(businesses).set(set).where(where).returning();
  return row;
}
