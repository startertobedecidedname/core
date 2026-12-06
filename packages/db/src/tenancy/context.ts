// withBusiness(): the only way to read or write tenant rows (ARCHITECTURE §3). It opens a
// transaction and sets the current business for that transaction only, so the RLS policies on every
// tenant table match that business's rows and nothing else. A query outside it matches nothing.
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgTransaction } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { OUTBOX_SCAN_SETTING } from '../schema/jobs.js';
import { TENANT_SETTING } from '../schema/tenancy.js';

/** A Drizzle database over the app_user pool. */
export type Database = NodePgDatabase<Record<string, unknown>>;

/** The transaction that withBusiness() opens. */
export type TenantTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

declare const tenantContextBrand: unique symbol;

/**
 * Handed to `fn` by withBusiness(). Repository functions take this, never a database or a pool, so
 * they can only run inside a tenant transaction. Once `fn` has settled, reading `tx` throws, and once
 * the transaction has ended, a `tx` taken out of it refuses every query.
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

const CLOSED = 'this tenant context is no longer valid: its transaction ended';

interface PoolLike {
  connect(): Promise<pg.PoolClient>;
  readonly totalCount: number;
}

/**
 * The pool behind `db`, or undefined. Judged by shape as well as class, so a pool built from another
 * copy of `pg` is accepted; a single `pg.Client` has no `totalCount`.
 */
function poolOf(db: Database): PoolLike | undefined {
  const client = (db as unknown as { $client?: unknown }).$client;
  if (client instanceof pg.Pool) return client;
  const c = client as Partial<PoolLike> | null | undefined;
  return c && typeof c.connect === 'function' && typeof c.totalCount === 'number'
    ? (c as PoolLike)
    : undefined;
}

const currentSetting = sql`select current_setting(${TENANT_SETTING}, true) as id`;

/**
 * True when the session carries the tenant setting or the outbox scan's setting (ARCHITECTURE §3).
 * The worker's boot guard checks its connections with it too.
 */
export const TENANCY_SETTINGS_PRESENT_SQL =
  `(nullif(current_setting('${TENANT_SETTING}', true), '') is not null` +
  ` or nullif(current_setting('${OUTBOX_SCAN_SETTING}', true), '') is not null)`;

const settingsPresent = `select ${TENANCY_SETTINGS_PRESENT_SQL} as present`;

async function carriesNoSetting(client: pg.PoolClient): Promise<boolean> {
  try {
    const { rows } = await client.query<{ present: boolean }>(settingsPresent);
    return rows[0]?.present === false;
  } catch {
    return false;
  }
}

/**
 * Runs `fn` in a transaction whose RLS context is `businessId`. The setting is transaction-local
 * (`set_config(..., true)`): it ends with the transaction, on commit and on rollback, so a pooled
 * connection never carries one request's business into the next.
 *
 * withBusiness() takes its own connection from the pool and runs the transaction over a guard on
 * that connection. Once the transaction has ended, the guard refuses every query, so neither the
 * context, nor a `tx` taken out of it, nor a query built inside `fn` and run later, can reach the
 * connection after it goes back to the pool. A connection that still carries any tenant setting
 * afterwards (fn ended the transaction itself and set one at session level) is closed, not reused.
 *
 * The transaction runs on its own plain Drizzle instance: the caller's schema, logger and casing
 * options do not apply inside it. Repositories use the query builder, not relational queries; query
 * logging for tenant transactions is wired here when observability arrives (P0-18).
 *
 * Refused, because each would let a setting reach queries it was not meant for:
 * - `db` that is already a transaction: the inner setting would outlive the inner call;
 * - `db` over a single client rather than a pool: concurrent calls would share one connection;
 * - a connection that already carries a setting, the tenant's or the outbox scan's (a
 *   session-level `SET` or a connection option);
 * - `fn` leaving the setting changed: the transaction is rolled back and the call fails. This check
 *   sees only the end state. A switch that is restored inside `fn` is kept out by the rule that no
 *   source file outside the tenancy module names the setting (tenant-setting-scan.test.ts).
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
  const pool = poolOf(db);
  if (!pool) {
    throw new Error(
      'withBusiness() needs a pool: a single client would be shared by concurrent calls',
    );
  }

  const client = await pool.connect();
  let open = true;
  const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
  const guarded = {
    query: (...args: unknown[]) => (open ? query(...args) : Promise.reject(new Error(CLOSED))),
  };
  const guardedDb = drizzle({ client: guarded as unknown as pg.PoolClient }) as unknown as Database;

  let fnError: { error: unknown } | undefined;
  let healthy = false;
  try {
    const result = await guardedDb.transaction(async (tx) => {
      const before = await tx.execute<{ present: boolean }>(sql.raw(settingsPresent));
      if (before.rows[0]?.present !== false) {
        throw new Error('withBusiness() refused: the connection already carries a tenant setting');
      }
      await tx.execute(sql`select set_config(${TENANT_SETTING}, ${id}, true)`);

      let fnOpen = true;
      const ctx = Object.freeze({
        businessId: id,
        get tx(): TenantTransaction {
          if (!fnOpen) throw new Error(CLOSED);
          return tx;
        },
      }) as unknown as TenantContext;
      let value: T;
      try {
        value = await fn(ctx);
      } catch (error) {
        fnError = { error };
        throw error;
      } finally {
        fnOpen = false;
      }

      let after;
      try {
        after = await tx.execute<{ id: string | null }>(currentSetting);
      } catch (cause) {
        throw new Error(
          'the transaction was aborted inside withBusiness(): a query failed and its error was ' +
            'caught; rolled back',
          { cause },
        );
      }
      if (after.rows[0]?.id !== id) {
        throw new Error('the tenant setting changed inside withBusiness(); rolled back');
      }
      return value;
    });
    healthy = true;
    return result;
  } catch (error) {
    // An error thrown by fn leaves a healthy connection: the rollback ran. Anything else (begin, the
    // checks, commit or rollback failing) may not, so that connection is closed rather than reused.
    healthy = fnError !== undefined && fnError.error === error;
    throw error;
  } finally {
    open = false;
    // A connection goes back to the pool only if it carries no tenant setting at all: fn could have
    // ended the transaction itself and left a session-level setting behind.
    if (healthy) healthy = await carriesNoSetting(client);
    client.release(healthy ? undefined : true);
  }
}
