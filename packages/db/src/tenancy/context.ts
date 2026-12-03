// withBusiness(): the only way to read or write tenant rows (ARCHITECTURE §3). It opens a
// transaction and sets the current business for that transaction only, so the RLS policies on every
// tenant table match that business's rows and nothing else. A query outside it matches nothing.
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { TENANT_SETTING } from '../schema/tenancy.js';

/** A Drizzle database over the app_user pool. */
export type Database = NodePgDatabase<Record<string, unknown>>;

/** The transaction that withBusiness() opens. */
export type TenantTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

declare const tenantContextBrand: unique symbol;

/**
 * Handed to `fn` by withBusiness(). Repository functions take this, never a database or a pool, so
 * they can only run inside a tenant transaction. Do not keep it after `fn` returns.
 */
export interface TenantContext {
  readonly businessId: string;
  readonly tx: TenantTransaction;
  readonly [tenantContextBrand]: true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Returns `id` in canonical (lower-case) form, or throws. Guards every id that reaches a filter: an
 * undefined id must never turn into "no filter" (QUALITY §1 rule 5).
 */
export function assertUuid(id: unknown, what = 'id'): string {
  if (typeof id !== 'string' || !UUID.test(id.toLowerCase())) {
    throw new TypeError(`${what} must be a UUID`);
  }
  return id.toLowerCase();
}

/**
 * Runs `fn` in a transaction whose RLS context is `businessId`. The setting is transaction-local
 * (`set_config(..., true)`): it ends with the transaction, on commit and on rollback, so a pooled
 * connection never carries one request's business into the next.
 */
export async function withBusiness<T>(
  db: Database,
  businessId: string,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  const id = assertUuid(businessId, 'businessId');
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config(${TENANT_SETTING}, ${id}, true)`);
    const ctx = Object.freeze({ businessId: id, tx }) as unknown as TenantContext;
    return fn(ctx);
  });
}
