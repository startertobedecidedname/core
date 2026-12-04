// The audit log (ARCHITECTURE §12, GUARDRAILS §4). audit() is the only writer: it adds one entry
// under the context's business, inside the caller's transaction, so the entry commits or rolls back
// with the change it records. The database numbers and chains each entry and refuses every UPDATE,
// DELETE and TRUNCATE (migration 0002).
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { auditLogs, platformAuditLogs } from '../schema/audit.js';
import { assertUuid, type Database, type TenantContext } from '../tenancy/context.js';

export type AuditActorType = (typeof auditLogs.actorType.enumValues)[number];

export interface AuditEntry {
  /** Who: a user (with id), the system (no id), or the platform's own staff tooling (with id). */
  readonly actor: { readonly type: AuditActorType; readonly id?: string };
  /** What: `<area>.<verb>`, lower-case and dotted, at most 128 characters: `membership.add`. */
  readonly action: string;
  /** To what: a type (`business`, `membership`, ...) and that thing's opaque id (letters, digits,
   * `_` and `-`; never free text such as an email address). */
  readonly subject: { readonly type: string; readonly id: string };
  /**
   * At most 32 entries. Keys are lower-case identifiers; values are short codes or ids (letters,
   * digits, `_ . : -`, at most 128), integers (at most 15 digits) or booleans. Never personal data
   * or secrets (GUARDRAILS §3): an entry can never be changed or erased.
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

// The same rules as the database's checks (migration 0002), so a bad entry fails here, as a
// TypeError, before it can abort the caller's transaction.
const ACTION = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;
const SUBJECT_TYPE = /^[a-z][a-z_]{0,63}$/;
const SUBJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const META_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const META_STRING = /^[A-Za-z0-9_.:-]{0,128}$/;
const META_MAX_ENTRIES = 32;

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
  if (!SUBJECT_TYPE.test(e.subject.type)) throw new TypeError('audit: invalid subject type');
  if (!SUBJECT_ID.test(e.subject.id)) {
    throw new TypeError('audit: subject id must be an opaque id (letters, digits, _ and -)');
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
    if (!META_KEY.test(key) || !metaValueOk(value)) {
      throw new TypeError('audit: meta holds short codes, ids, integers and booleans only');
    }
  }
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

/** The context business's entries in order, `limit` at a time, after `afterSeq`. */
export async function listAuditLog(
  ctx: TenantContext,
  options: { afterSeq?: number; limit?: number } = {},
): Promise<AuditLogEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 1000);
  return ctx.tx
    .select(columns)
    .from(auditLogs)
    .where(and(eq(auditLogs.businessId, ctx.businessId), gt(auditLogs.seq, options.afterSeq ?? 0)))
    .orderBy(asc(auditLogs.seq))
    .limit(limit);
}

export type AuditChainResult =
  | { readonly ok: true; readonly rows: number }
  | {
      readonly ok: false;
      readonly rows: number;
      /** The first seq at which the chain does not hold. */
      readonly brokenAt: number;
      /** `gap`: a seq is missing. `link`: prev_hash is not the previous row's hash. `hash`: the
       * row's content does not match its hash. `missing`: the chain ends before the known head.
       * `anchor`: the row at the known head's seq no longer has the hash recorded for it. */
      readonly reason: 'gap' | 'link' | 'hash' | 'missing' | 'anchor';
    };

const PAGE = 1000;

/**
 * Checks the context business's whole chain: numbering from 1 with no gap, each row linked to the
 * one before it, and each row's hash matching its content.
 *
 * On its own this proves the log was not changed by anyone who cannot also recompute the hashes
 * (app_user, which cannot change rows at all). The table owner or a superuser can rewrite the chain
 * consistently, or cut its tail. Against them, pass a head recorded outside the database earlier
 * (`seq` and `hash`, for example a daily anchor): a cut tail is `missing`, a rewrite is `anchor`.
 */
export async function verifyAuditChain(
  ctx: TenantContext,
  knownHead?: { readonly seq: number; readonly hash: string },
): Promise<AuditChainResult> {
  let expected = 1;
  let previous = '';
  let rows = 0;
  let hashAtHead: string | undefined;
  for (;;) {
    const page = await ctx.tx
      .select({
        seq: auditLogs.seq,
        prevHash: auditLogs.prevHash,
        hash: auditLogs.hash,
        digestOk: sql<boolean>`${auditLogs.hash} = audit_log_digest(${auditLogs.prevHash},
          ${auditLogs.businessId}, ${auditLogs.seq}, ${auditLogs.at}, ${auditLogs.actorType},
          ${auditLogs.actorId}, ${auditLogs.action}, ${auditLogs.subjectType},
          ${auditLogs.subjectId}, ${auditLogs.meta})`,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.businessId, ctx.businessId), gt(auditLogs.seq, expected - 1)))
      .orderBy(asc(auditLogs.seq))
      .limit(PAGE);
    for (const r of page) {
      rows += 1;
      if (r.seq !== expected) return { ok: false, rows, brokenAt: expected, reason: 'gap' };
      if (r.prevHash !== previous) return { ok: false, rows, brokenAt: r.seq, reason: 'link' };
      if (!r.digestOk) return { ok: false, rows, brokenAt: r.seq, reason: 'hash' };
      if (r.seq === knownHead?.seq) hashAtHead = r.hash;
      previous = r.hash;
      expected += 1;
    }
    if (page.length < PAGE) break;
  }
  if (knownHead && knownHead.seq > rows) {
    return { ok: false, rows, brokenAt: rows + 1, reason: 'missing' };
  }
  if (knownHead && knownHead.seq > 0 && hashAtHead !== knownHead.hash) {
    return { ok: false, rows, brokenAt: knownHead.seq, reason: 'anchor' };
  }
  return { ok: true, rows };
}

// The platform audit log (product-lead ruling, 2026-12-03): events with no business (sign-ins,
// platform staff, the billing system) in one platform-level chain, under the same rules as a
// business's log. Business events never go here; they stay in their business's chain (audit()).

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

/** The platform entries in order, `limit` at a time, after `afterSeq`. Needs app_platform. */
export async function listPlatformAuditLog(
  db: Database,
  options: { afterSeq?: number; limit?: number } = {},
): Promise<PlatformAuditLogEntry[]> {
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 1000);
  return db
    .select(platformColumns)
    .from(platformAuditLogs)
    .where(gt(platformAuditLogs.seq, options.afterSeq ?? 0))
    .orderBy(asc(platformAuditLogs.seq))
    .limit(limit);
}

/**
 * Checks the whole platform chain as verifyAuditChain() checks a business's: numbering from 1 with
 * no gap, each row linked to the one before it, each hash matching its content and, given a head
 * recorded outside the database earlier, that the chain still reaches it unchanged. Needs
 * app_platform.
 */
export async function verifyPlatformAuditChain(
  db: Database,
  knownHead?: { readonly seq: number; readonly hash: string },
): Promise<AuditChainResult> {
  let expected = 1;
  let previous = '';
  let rows = 0;
  let hashAtHead: string | undefined;
  const t = platformAuditLogs;
  for (;;) {
    const page = await db
      .select({
        seq: t.seq,
        prevHash: t.prevHash,
        hash: t.hash,
        digestOk: sql<boolean>`${t.hash} = platform_audit_log_digest(${t.prevHash}, ${t.seq},
          ${t.at}, ${t.actorType}, ${t.actorId}, ${t.action}, ${t.subjectType}, ${t.subjectId},
          ${t.meta})`,
      })
      .from(t)
      .where(gt(t.seq, expected - 1))
      .orderBy(asc(t.seq))
      .limit(PAGE);
    for (const r of page) {
      rows += 1;
      if (r.seq !== expected) return { ok: false, rows, brokenAt: expected, reason: 'gap' };
      if (r.prevHash !== previous) return { ok: false, rows, brokenAt: r.seq, reason: 'link' };
      if (!r.digestOk) return { ok: false, rows, brokenAt: r.seq, reason: 'hash' };
      if (r.seq === knownHead?.seq) hashAtHead = r.hash;
      previous = r.hash;
      expected += 1;
    }
    if (page.length < PAGE) break;
  }
  if (knownHead && knownHead.seq > rows) {
    return { ok: false, rows, brokenAt: rows + 1, reason: 'missing' };
  }
  if (knownHead && knownHead.seq > 0 && hashAtHead !== knownHead.hash) {
    return { ok: false, rows, brokenAt: knownHead.seq, reason: 'anchor' };
  }
  return { ok: true, rows };
}
