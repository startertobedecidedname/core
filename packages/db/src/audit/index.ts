// The audit log (ARCHITECTURE §12, GUARDRAILS §4). audit() is the only writer: it adds one entry
// under the context's business, inside the caller's transaction, so the entry commits or rolls back
// with the change it records. The database numbers and chains each entry and refuses every UPDATE,
// DELETE and TRUNCATE (migration 0002). Events with no business go in the platform chain
// (platformAudit(), migration 0003). Verification recomputes every hash in the application
// (chain.ts), so it does not trust any function the table owner could replace.
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { auditLogs, platformAuditLogs } from '../schema/audit.js';
import { assertUuid, type Database, type TenantContext } from '../tenancy/context.js';
import {
  PAGE,
  RAW_COLUMNS,
  verifyRows,
  type AuditChainResult,
  type KnownHead,
  type RawChainRow,
} from './chain.js';

export type { AuditChainResult, KnownHead } from './chain.js';

export type AuditActorType = (typeof auditLogs.actorType.enumValues)[number];

export interface AuditEntry {
  /**
   * Who: a user (with id), the system (no id), or the platform's own staff (with id; a staff
   * action on one business goes in that business's chain, one that concerns no business in the
   * platform chain).
   */
  readonly actor: { readonly type: AuditActorType; readonly id?: string };
  /** What: `<area>.<verb>`, lower-case and dotted, at most 128 characters: `membership.add`. */
  readonly action: string;
  /** To what: a registered subject type (SUBJECT_TYPES) and that thing's id, in its format. */
  readonly subject: { readonly type: string; readonly id: string };
  /**
   * At most 32 entries. Keys are lower-case identifiers that name no personal data or secret
   * (META_DENIED_WORDS); values are short codes or ids (letters, digits, `_ . : -`, at most 128),
   * integers (at most 15 digits) or booleans. Never personal data or secrets (GUARDRAILS §3): an
   * entry can never be changed or erased. The checks bound the shape and the key names; what a
   * value means is the caller's responsibility, and review's.
   */
  readonly meta?: Readonly<Record<string, AuditMetaValue>>;
}

export type AuditMetaValue = string | number | boolean;

export interface AuditLogEntry {
  readonly businessId: string;
  readonly seq: number;
  readonly at: Date;
  readonly actorType: AuditActorType;
  readonly actorId: string | null;
  readonly action: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly meta: Record<string, AuditMetaValue>;
  readonly prevHash: string;
  readonly hash: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Every subject type an entry may name, with the format of its id. A subject id is always an
 * opaque id, never free text. An item that audits a new kind of thing registers it here (with
 * review); an unregistered type is refused.
 */
export const SUBJECT_TYPES: Readonly<Record<string, RegExp>> = {
  business: UUID,
  membership: UUID,
  user: UUID,
  session: UUID,
};

/**
 * Words that may not appear in a meta key (as a whole `_`-separated part): they name personal data
 * or secrets. The same list as the database's audit_meta_ok() (migration 0002); a test keeps the two
 * equal.
 */
export const META_DENIED_WORDS: readonly string[] = [
  'name',
  'email',
  'mail',
  'phone',
  'mobile',
  'tel',
  'address',
  'street',
  'postcode',
  'zip',
  'ip',
  'ipv4',
  'ipv6',
  'dob',
  'birth',
  'birthday',
  'geo',
  'lat',
  'lng',
  'lon',
  'location',
  'token',
  'secret',
  'key',
  'password',
  'passwd',
  'otp',
  'pin',
  'card',
  'pan',
  'cvc',
  'cvv',
  'iban',
  'ssn',
];

// The same rules as the database's checks (migration 0002), so a bad entry fails here, as a
// TypeError, before it can abort the caller's transaction.
const ACTION = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;
const META_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const META_STRING = /^[A-Za-z0-9_.:-]{0,128}$/;
const META_MAX_ENTRIES = 32;
const DENIED = new Set(META_DENIED_WORDS);

function metaKeyOk(key: string): boolean {
  return META_KEY.test(key) && !key.split('_').some((w) => DENIED.has(w));
}

function metaValueOk(value: unknown): boolean {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'string') return META_STRING.test(value);
  return (
    typeof value === 'number' && Number.isInteger(value) && /^-?[0-9]{1,15}$/.test(String(value))
  );
}
const ACTOR_TYPES = new Set<string>(auditLogs.actorType.enumValues);

function checkEntry(e: AuditEntry): void {
  if (!ACTOR_TYPES.has(e.actor.type)) throw new TypeError('audit: unknown actor type');
  if (e.actor.type === 'system') {
    if (e.actor.id !== undefined) throw new TypeError('audit: a system actor has no id');
  } else {
    assertUuid(e.actor.id, 'audit: actor id');
  }
  if (!ACTION.test(e.action) || e.action.length > 128) {
    throw new TypeError('audit: action must be dotted lower-case, at most 128 characters');
  }
  const idFormat = Object.hasOwn(SUBJECT_TYPES, e.subject.type)
    ? SUBJECT_TYPES[e.subject.type]
    : undefined;
  if (idFormat === undefined) throw new TypeError('audit: unregistered subject type');
  if (typeof e.subject.id !== 'string' || !idFormat.test(e.subject.id)) {
    throw new TypeError(`audit: a ${e.subject.type} subject id must be in its registered format`);
  }
  const meta: unknown = e.meta ?? {};
  if (
    typeof meta !== 'object' ||
    meta === null ||
    Object.getPrototypeOf(meta) !== Object.prototype
  ) {
    throw new TypeError('audit: meta must be a plain object');
  }
  const entries = Object.entries(meta);
  if (entries.length > META_MAX_ENTRIES) {
    throw new TypeError(`audit: meta has over ${String(META_MAX_ENTRIES)} entries`);
  }
  for (const [key, value] of entries) {
    if (!metaKeyOk(key) || !metaValueOk(value)) {
      throw new TypeError(
        'audit: meta keys name no personal data; values are short codes, ids, integers, booleans',
      );
    }
  }
}

/** Throws unless `options` are a whole afterSeq of 0 or more and a whole limit of 1 to 1000. */
function pageOptions(options: { afterSeq?: number; limit?: number }) {
  const afterSeq = options.afterSeq ?? 0;
  const limit = options.limit ?? 100;
  if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) {
    throw new TypeError('audit: afterSeq must be a whole number, 0 or more');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new TypeError('audit: limit must be a whole number from 1 to 1000');
  }
  return { afterSeq, limit };
}

const columns = {
  businessId: auditLogs.businessId,
  seq: auditLogs.seq,
  at: auditLogs.at,
  actorType: auditLogs.actorType,
  actorId: auditLogs.actorId,
  action: auditLogs.action,
  subjectType: auditLogs.subjectType,
  subjectId: auditLogs.subjectId,
  meta: auditLogs.meta,
  prevHash: auditLogs.prevHash,
  hash: auditLogs.hash,
};

/** Adds one entry to the context business's audit log, in the caller's transaction. */
export async function audit(ctx: TenantContext, entry: AuditEntry): Promise<AuditLogEntry> {
  checkEntry(entry);
  const [row] = await ctx.tx
    .insert(auditLogs)
    .values({
      businessId: ctx.businessId,
      actorType: entry.actor.type,
      actorId: entry.actor.id ?? null,
      action: entry.action,
      subjectType: entry.subject.type,
      subjectId: entry.subject.id,
      meta: { ...(entry.meta ?? {}) },
    })
    .returning(columns);
  if (!row) throw new Error('audit: the insert returned no row');
  return row;
}

/** The context business's entries in order, `limit` (1 to 1000) at a time, after `afterSeq`. */
export async function listAuditLog(
  ctx: TenantContext,
  options: { afterSeq?: number; limit?: number } = {},
): Promise<AuditLogEntry[]> {
  const { afterSeq, limit } = pageOptions(options);
  return ctx.tx
    .select(columns)
    .from(auditLogs)
    .where(and(eq(auditLogs.businessId, ctx.businessId), gt(auditLogs.seq, afterSeq)))
    .orderBy(asc(auditLogs.seq))
    .limit(limit);
}

/**
 * Checks the context business's whole chain: numbering from 1 with no gap, each row linked to the
 * one before it, and each row's hash recomputed here from its raw columns (never by a database
 * function, which the table owner could replace).
 *
 * On its own this proves the log was not changed by anyone who cannot also recompute the hashes
 * (app_user, which cannot change rows at all). The table owner or a superuser can rewrite the chain
 * consistently, or cut its tail. Against them, pass a head recorded outside the database earlier
 * (`seq` and `hash`: the hourly anchor of P0-22): a cut tail is `missing`, a rewrite is `anchor`.
 */
export async function verifyAuditChain(
  ctx: TenantContext,
  knownHead?: KnownHead,
): Promise<AuditChainResult> {
  return verifyRows(
    async (afterSeq) =>
      (
        await ctx.tx.execute<RawChainRow & Record<string, unknown>>(
          sql`select ${sql.raw(RAW_COLUMNS)}, business_id::pg_catalog.text as business_id
              from public.audit_logs
              where business_id = ${ctx.businessId} and seq > ${afterSeq}
              order by public.audit_logs.seq limit ${PAGE}`,
        )
      ).rows,
    'business',
    knownHead,
  );
}

// The platform audit log (product-lead ruling, 2026-12-03): events with no business (sign-ins,
// platform staff actions that concern no business, the billing system) in one platform-level chain,
// under the same rules as a business's log. Business events never go here.

/** A database handle or a transaction on it: a platform entry joins the caller's transaction. */
export type PlatformAuditWriter = Pick<Database, 'insert'>;

/**
 * Adds one entry to the platform audit log, in the caller's transaction when given one. app_user
 * can only add entries (it has no SELECT on the table), so this returns nothing.
 */
export async function platformAudit(db: PlatformAuditWriter, entry: AuditEntry): Promise<void> {
  checkEntry(entry);
  await db.insert(platformAuditLogs).values({
    actorType: entry.actor.type,
    actorId: entry.actor.id ?? null,
    action: entry.action,
    subjectType: entry.subject.type,
    subjectId: entry.subject.id,
    meta: { ...(entry.meta ?? {}) },
  });
}

export type PlatformAuditLogEntry = Omit<AuditLogEntry, 'businessId'>;

const platformColumns = {
  seq: platformAuditLogs.seq,
  at: platformAuditLogs.at,
  actorType: platformAuditLogs.actorType,
  actorId: platformAuditLogs.actorId,
  action: platformAuditLogs.action,
  subjectType: platformAuditLogs.subjectType,
  subjectId: platformAuditLogs.subjectId,
  meta: platformAuditLogs.meta,
  prevHash: platformAuditLogs.prevHash,
  hash: platformAuditLogs.hash,
};

/** The platform entries in order, `limit` (1 to 1000) at a time, after `afterSeq`. app_platform. */
export async function listPlatformAuditLog(
  db: Database,
  options: { afterSeq?: number; limit?: number } = {},
): Promise<PlatformAuditLogEntry[]> {
  const { afterSeq, limit } = pageOptions(options);
  return db
    .select(platformColumns)
    .from(platformAuditLogs)
    .where(gt(platformAuditLogs.seq, afterSeq))
    .orderBy(asc(platformAuditLogs.seq))
    .limit(limit);
}

/** Checks the whole platform chain as verifyAuditChain() checks a business's. Needs app_platform. */
export async function verifyPlatformAuditChain(
  db: Database,
  knownHead?: KnownHead,
): Promise<AuditChainResult> {
  return verifyRows(
    async (afterSeq) =>
      (
        await db.execute<RawChainRow & Record<string, unknown>>(
          sql`select ${sql.raw(RAW_COLUMNS)} from public.platform_audit_logs
              where seq > ${afterSeq} order by public.platform_audit_logs.seq limit ${PAGE}`,
        )
      ).rows,
    'platform',
    knownHead,
  );
}
