// withBusiness(): the only way to read or write tenant rows (ARCHITECTURE §3). It opens a
// transaction and sets the current business for that transaction only, so the RLS policies on every
// tenant table match that business's rows and nothing else. A query outside it matches nothing.
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgTransaction } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { TENANT_SETTING } from '../schema/tenancy.js';

/** A Drizzle database over the app_user pool. */
export type Database = NodePgDatabase<Record<string, unknown>>;

/** The transaction that withBusiness() opens. */
export type TenantTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

declare const tenantContextBrand: unique symbol;

/**
 * Handed to `fn` by withBusiness(). Repository functions take this, never a database or a pool, so
 * they can only run inside a tenant transaction. Once `fn` has settled, reading `tx` throws: a kept
 * context cannot run queries on a connection that has gone back to the pool.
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
 *
 * Refused, because each would let the setting reach queries it was not meant for:
 * - `db` that is already a transaction: the inner setting would outlive the inner call;
 * - `db` over a single client rather than a pool: concurrent calls would share one connection;
 * - `fn` changing the setting: the transaction is rolled back and the call fails.
 */
export async function withBusiness<T>(
  db: Database,
  businessId: string,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  const id = assertUuid(businessId, 'businessId');
  if ((db as unknown) instanceof PgTransaction) {
    throw new Error('withBusiness() cannot run inside another transaction');
  }
  if (!((db as unknown as { $client?: unknown }).$client instanceof pg.Pool)) {
    throw new Error(
      'withBusiness() needs a pool: a single client would be shared by concurrent calls',
    );
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config(${TENANT_SETTING}, ${id}, true)`);
    let open = true;
    const ctx = Object.freeze({
      businessId: id,
      get tx(): TenantTransaction {
        if (!open) throw new Error('this tenant context is no longer valid: its transaction ended');
        return tx;
      },
    }) as unknown as TenantContext;
    try {
      const result = await fn(ctx);
      const after = await tx.execute<{ id: string | null }>(
        sql`select current_setting(${TENANT_SETTING}, true) as id`,
      );
      if (after.rows[0]?.id !== id) {
        throw new Error('the tenant setting changed inside withBusiness(); rolled back');
      }
      return result;
    } finally {
      open = false;
    }
  });
}
