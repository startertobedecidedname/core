// The audit log (ARCHITECTURE §12, GUARDRAILS §4). audit() is the only writer: it adds one entry
// under the context's business, inside the caller's transaction, so the entry commits or rolls back
// with the change it records. The database numbers and chains each entry and refuses every UPDATE,
// DELETE and TRUNCATE (migration 0002).
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { auditLogs } from '../schema/audit.js';
import { assertUuid, type TenantContext } from '../tenancy/context.js';

export type AuditActorType = (typeof auditLogs.actorType.enumValues)[number];

export interface AuditEntry {
  /** Who: a user (with id), the system (no id), or the platform's own staff tooling (with id). */
  readonly actor: { readonly type: AuditActorType; readonly id?: string };
  /** What: `<area>.<verb>`, lower-case and dotted, for example `membership.add`. */
  readonly action: string;
  /** To what: a type (`business`, `membership`, ...) and that thing's id. */
  readonly subject: { readonly type: string; readonly id: string };
  /** Ids, codes and changed field names only. Never personal data or secrets (GUARDRAILS §3). */
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface AuditLogEntry {
  readonly businessId: string;
  readonly seq: number;
  readonly at: Date;
  readonly actorType: AuditActorType;
  readonly actorId: string | null;
  readonly action: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly meta: Record<string, unknown>;
  readonly prevHash: string;
  readonly hash: string;
}

/** The largest `meta` accepted, in bytes of JSON (the database enforces the same limit). */
export const AUDIT_META_LIMIT = 4096;

const ACTION = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;
const SUBJECT_TYPE = /^[a-z][a-z_]{0,63}$/;
const ACTOR_TYPES = new Set<string>(auditLogs.actorType.enumValues);

function checkEntry(e: AuditEntry): void {
  if (!ACTOR_TYPES.has(e.actor.type)) throw new TypeError('audit: unknown actor type');
  if (e.actor.type === 'system') {
    if (e.actor.id !== undefined) throw new TypeError('audit: a system actor has no id');
  } else {
    assertUuid(e.actor.id, 'audit: actor id');
  }
  if (!ACTION.test(e.action)) throw new TypeError('audit: action must be dotted lower-case');
  if (!SUBJECT_TYPE.test(e.subject.type)) throw new TypeError('audit: invalid subject type');
  if (e.subject.id.length < 1 || e.subject.id.length > 128) {
    throw new TypeError('audit: subject id must be 1 to 128 characters');
  }
  const meta: unknown = e.meta ?? {};
  if (
    typeof meta !== 'object' ||
    meta === null ||
    Object.getPrototypeOf(meta) !== Object.prototype
  ) {
    throw new TypeError('audit: meta must be a plain object');
  }
  if (Buffer.byteLength(JSON.stringify(meta)) > AUDIT_META_LIMIT) {
    throw new TypeError(`audit: meta is over ${String(AUDIT_META_LIMIT)} bytes`);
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
       * row's content does not match its hash. `missing`: the chain ends before the known head. */
      readonly reason: 'gap' | 'link' | 'hash' | 'missing';
    };

const PAGE = 1000;

/**
 * Checks the context business's whole chain: numbering from 1 with no gap, each row linked to the
 * one before it, and each row's hash matching its content. Deleting the newest rows leaves a valid
 * shorter chain, so a caller that recorded a head (for example in a daily anchor) passes it in.
 */
export async function verifyAuditChain(
  ctx: TenantContext,
  knownHead?: { readonly seq: number },
): Promise<AuditChainResult> {
  let expected = 1;
  let previous = '';
  let rows = 0;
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
      previous = r.hash;
      expected += 1;
    }
    if (page.length < PAGE) break;
  }
  if (knownHead && knownHead.seq > rows) {
    return { ok: false, rows, brokenAt: rows + 1, reason: 'missing' };
  }
  return { ok: true, rows };
}
