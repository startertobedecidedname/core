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

/**
 * What a business may change about itself. Its status (holds, suspensions, activation), currency
 * and country belong to the flows that own them, and app_user holds no UPDATE grant on them.
 */
export type BusinessPatch = Partial<Pick<NewBusiness, 'name' | 'timezone' | 'locale'>>;

const PATCHABLE: ReadonlySet<string> = new Set(['name', 'timezone', 'locale']);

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
  // Refuse, rather than ignore, a field the type does not allow (a caller may bypass the type).
  for (const key of Object.keys(patch)) {
    if (!PATCHABLE.has(key)) throw new InvalidInputError(key);
  }
  const set: Partial<Pick<Business, 'name' | 'timezone' | 'locale'>> = {};
  if (patch.name !== undefined) set.name = checkName(patch.name);
  if (patch.timezone !== undefined) set.timezone = checkTimezone(patch.timezone);
  if (patch.locale !== undefined) set.locale = checkLocale(patch.locale);
  const where = and(eq(businesses.id, assertUuid(id)), eq(businesses.id, ctx.businessId));
  if (Object.keys(set).length === 0) {
    const [row] = await ctx.tx.select().from(businesses).where(where);
    return row;
  }
  const [row] = await ctx.tx.update(businesses).set(set).where(where).returning();
  return row;
}
