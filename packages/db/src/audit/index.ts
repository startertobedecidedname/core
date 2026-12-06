// The audit log (ARCHITECTURE §12, GUARDRAILS §4). audit() is the only writer: it adds one entry
// under the context's business, inside the caller's transaction, so the entry commits or rolls back
// with the change it records. The database numbers and chains each entry and refuses every UPDATE,
// DELETE and TRUNCATE (migration 0002). Events with no business go in the platform chain
// (platformAudit(), migration 0003). Verification recomputes every hash in the application
// (chain.ts), so it does not trust any function the table owner could replace.
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { auditLogs, platformAuditLogs } from '../schema/audit.js';
import { renderedTenantCheck } from '../schema/tenancy.js';
import { assertUuid, type Database, type TenantContext } from '../tenancy/context.js';
import {
  checkKnownHead,
  factStatements,
  factsMatch,
  PAGE,
  RAW_COLUMNS,
  verifyRows,
  type AuditChainResult,
  type KnownHead,
  type RawChainRow,
  type TableFacts,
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
   * Registered keys only (META_KEYS), each value in its key's format. Never personal data or secrets
   * (GUARDRAILS §3): an entry can never be changed or erased. The registry bounds which keys exist
   * and the shape of their values; what a value means is the caller's responsibility, and review's.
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
  // A sealed secret in the credentials vault (packages/vault): stored, decrypted, re-wrapped.
  vault_secret: UUID,
};

/** The value formats a meta key may have. */
export type MetaFormat = 'code' | 'reference' | 'integer' | 'boolean';

/**
 * Every key an entry's meta may hold, with its value's format. A registry, not a deny-list: a key
 * that is not here is refused, so personal data cannot arrive under a name nobody thought to forbid.
 * The database's audit_meta_ok() (migration 0002) holds the same keys (a test keeps them equal), so
 * adding a key is a reviewed change to both. Never register a key for personal data or a secret.
 * - `code`: a lower-case code, `[a-z][a-z0-9_]*`, at most 64 (`name`, `magic_link`, `manager`).
 * - `reference`: an opaque id or provider reference, `[A-Za-z0-9_.:-]`, 1 to 128.
 * - `integer`: a whole number of at most 15 digits.
 * - `boolean`.
 */
export const META_KEYS: Readonly<Record<string, MetaFormat>> = {
  /** Which field or setting an action changed: `name`, `status`. */
  field: 'code',
  /** How an action was done: a sign-in method (`magic_link`, `passkey`, `google`, `apple`). */
  method: 'code',
  /** A business role (`owner`, `manager`, `cashier`, `kitchen`, `driver`). */
  role: 'code',
  /** The role before a change. */
  previous_role: 'code',
  /** Why, as a code: `expired`, `revoked`. */
  reason: 'code',
  /** How many things an action touched. */
  count: 'integer',
  /** A switch's new state. */
  enabled: 'boolean',
  /** An opaque id or provider reference. */
  reference: 'reference',
};

const META_FORMATS: Readonly<Record<MetaFormat, (value: unknown) => boolean>> = {
  code: (v) => typeof v === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(v),
  reference: (v) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(v),
  integer: (v) =>
    typeof v === 'number' && Number.isSafeInteger(v) && /^-?[0-9]{1,15}$/.test(String(v)),
  boolean: (v) => typeof v === 'boolean',
};

// The same rules as the database's checks (migration 0002), so a bad entry fails here, as a
// TypeError, before it can abort the caller's transaction.
const ACTION = /^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/;

function metaEntryOk(key: string, value: unknown): boolean {
  const format = Object.hasOwn(META_KEYS, key) ? META_KEYS[key] : undefined;
  return format !== undefined && META_FORMATS[format](value);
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
  for (const [key, value] of Object.entries(meta)) {
    if (!metaEntryOk(key, value)) {
      throw new TypeError('audit: meta takes registered keys only (META_KEYS), each in its format');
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

// The audit tables as migrations 0002 to 0004 build them (src/audit/chain.ts, factStatements).
const ACTOR_LABELS = 'user,system,platform';
const COLUMNS_TAIL =
  'actor_type public.audit_actor_type  -, actor_id uuid  -, action text  "default", ' +
  'subject_type text  "default", subject_id text  "default", meta jsonb  -, ' +
  'prev_hash text  "default", hash text  "default"';
const BUSINESS_FACTS: TableFacts = {
  relkind: 'r',
  rules: false,
  children: false,
  columns:
    'id uuid  -, business_id uuid  -, seq bigint  -, at timestamp with time zone  -, ' +
    COLUMNS_TAIL,
  keys: 'UNIQUE (business_id, seq), PRIMARY KEY (id)',
  policies:
    `tenant_isolation true * {-} ${renderedTenantCheck('business_id')} ` +
    renderedTenantCheck('business_id'),
  casts: false,
  labels: ACTOR_LABELS,
  checks:
    "audit_logs_action_check CHECK (((action ~ '^[a-z][a-z_]*(\\.[a-z][a-z_]*)+$'::text) AND (length(action) <= 128))) | audit_logs_actor_check CHECK (((actor_type = 'system'::public.audit_actor_type) = (actor_id IS NULL))) | audit_logs_hash_check CHECK (((hash ~ '^[0-9a-f]{64}$'::text) AND ((prev_hash = ''::text) OR (prev_hash ~ '^[0-9a-f]{64}$'::text)))) | audit_logs_meta_check CHECK (public.audit_meta_ok(meta)) | audit_logs_seq_check CHECK ((seq >= 1)) | audit_logs_subject_id_check CHECK ((subject_id ~ '^[A-Za-z0-9_-]{1,128}$'::text)) | audit_logs_subject_type_check CHECK (((subject_type ~ '^[a-z][a-z_]*$'::text) AND (length(subject_type) <= 64)))",
  triggers:
    'audit_logs_chain O 7 public.audit_logs_chain() 605a65ecf5e4cd1476dda41f7d65e33a true {"search_path=pg_catalog, pg_temp"} app_owner v | audit_logs_no_truncate O 34 public.audit_logs_append_only() 093caca0115de5eeee5a1c8e4708340d false {search_path=pg_catalog} app_owner v | audit_logs_no_update_or_delete O 26 public.audit_logs_append_only() 093caca0115de5eeee5a1c8e4708340d false {search_path=pg_catalog} app_owner v',
  functions:
    'public.audit_log_digest(text,uuid,bigint,timestamp with time zone,public.audit_actor_type,uuid,text,text,text,jsonb) 6ae541c884bd2f375bfced741b1b1374 false {search_path=pg_catalog} app_owner s | public.audit_meta_ok(jsonb) bc7bd3d367f66ba3b8e5d19f82f7fc1b false {search_path=pg_catalog} app_owner i',
};
const PLATFORM_FACTS: TableFacts = {
  relkind: 'r',
  rules: false,
  children: false,
  columns: 'id uuid  -, seq bigint  -, at timestamp with time zone  -, ' + COLUMNS_TAIL,
  keys: 'PRIMARY KEY (id), UNIQUE (seq)',
  policies:
    'platform_audit_logs_add true a {app_platform,app_user} - true | platform_audit_logs_read true r {app_platform} true -',
  casts: false,
  labels: ACTOR_LABELS,
  checks:
    "platform_audit_logs_action_check CHECK (((action ~ '^[a-z][a-z_]*(\\.[a-z][a-z_]*)+$'::text) AND (length(action) <= 128))) | platform_audit_logs_actor_check CHECK (((actor_type = 'system'::public.audit_actor_type) = (actor_id IS NULL))) | platform_audit_logs_hash_check CHECK (((hash ~ '^[0-9a-f]{64}$'::text) AND ((prev_hash = ''::text) OR (prev_hash ~ '^[0-9a-f]{64}$'::text)))) | platform_audit_logs_meta_check CHECK (public.audit_meta_ok(meta)) | platform_audit_logs_seq_check CHECK ((seq >= 1)) | platform_audit_logs_subject_id_check CHECK ((subject_id ~ '^[A-Za-z0-9_-]{1,128}$'::text)) | platform_audit_logs_subject_type_check CHECK (((subject_type ~ '^[a-z][a-z_]*$'::text) AND (length(subject_type) <= 64)))",
  triggers:
    'platform_audit_logs_chain O 7 public.platform_audit_logs_chain() 515d1ec0e7a148ff274a508155b534d2 true {"search_path=pg_catalog, pg_temp"} app_owner v | platform_audit_logs_no_truncate O 34 public.platform_audit_logs_append_only() 81b34485b50cc5a9c9b2311ad60331c7 false {search_path=pg_catalog} app_owner v | platform_audit_logs_no_update_or_delete O 26 public.platform_audit_logs_append_only() 81b34485b50cc5a9c9b2311ad60331c7 false {search_path=pg_catalog} app_owner v',
  functions:
    'public.audit_meta_ok(jsonb) bc7bd3d367f66ba3b8e5d19f82f7fc1b false {search_path=pg_catalog} app_owner i | public.platform_audit_log_digest(text,bigint,timestamp with time zone,public.audit_actor_type,uuid,text,text,text,jsonb) 4ee4d31578a88f99cd027b0d442d3c64 false {search_path=pg_catalog} app_owner s',
};

type Executor = Pick<Database, 'execute'>;

/** Locks `table`, pins search_path and checks the catalog. False if the table is not as built. */
async function tableIsAsBuilt(
  tx: Executor,
  table: 'audit_logs' | 'platform_audit_logs',
  expected: TableFacts,
): Promise<boolean> {
  const statements = factStatements(table);
  await tx.execute(sql.raw(statements.lock));
  await tx.execute(sql.raw(statements.searchPath));
  const { rows } = await tx.execute<TableFacts & Record<string, unknown>>(
    sql.raw(statements.facts),
  );
  return factsMatch(rows[0], expected);
}

/**
 * Runs `fn` inside a savepoint that is rolled back afterwards, so the pinned search_path (and the
 * lock, which the check no longer needs) does not outlive it in the caller's transaction. A
 * released savepoint would keep both. `tx` must be in a transaction.
 */
async function undone<T>(tx: Executor, fn: () => Promise<T>): Promise<T> {
  await tx.execute(sql.raw('savepoint audit_verify'));
  try {
    return await fn();
  } finally {
    await tx.execute(sql.raw('rollback to savepoint audit_verify'));
    await tx.execute(sql.raw('release savepoint audit_verify'));
  }
}

/** The facts of an audit table as the catalog has them now (for tests and diagnosis). */
export async function auditTableFacts(
  tx: Executor,
  table: 'audit_logs' | 'platform_audit_logs',
): Promise<TableFacts | undefined> {
  const statements = factStatements(table);
  return undone(tx, async () => {
    await tx.execute(sql.raw(statements.searchPath));
    return (await tx.execute<TableFacts & Record<string, unknown>>(sql.raw(statements.facts)))
      .rows[0];
  });
}

const SCHEMA_CHANGED: AuditChainResult = { ok: false, rows: 0, brokenAt: 0, reason: 'schema' };

/**
 * Checks the context business's whole chain: numbering from 1 with no gap, each row linked to the
 * one before it, and each row's hash recomputed here from its raw columns (never by a database
 * function, which the table owner could replace). First it locks the table against DDL for the
 * rest of the transaction and checks the catalog: a table the owner has changed in a way that can
 * alter what this read returns is `schema`, and nothing is read (src/audit/chain.ts).
 *
 * On its own this proves the log was not changed by anyone who cannot also recompute the hashes
 * (app_user, which cannot change rows at all). The table owner or a superuser can rewrite the chain
 * consistently, or cut its tail. Against them, pass a head recorded outside the database earlier
 * (`seq` and `hash`: the hourly anchor of P0-22): a cut tail is `missing`, a rewrite is `anchor`.
 * A superuser can also forge the catalog; P0-22's exported copies of the entries cover that.
 */
export async function verifyAuditChain(
  ctx: TenantContext,
  knownHead?: KnownHead,
): Promise<AuditChainResult> {
  checkKnownHead(knownHead);
  return undone(ctx.tx, async () => {
    if (!(await tableIsAsBuilt(ctx.tx, 'audit_logs', BUSINESS_FACTS))) return SCHEMA_CHANGED;
    return verifyRows(
      async (afterSeq) =>
        (
          await ctx.tx.execute<RawChainRow & Record<string, unknown>>(
            sql`select ${sql.raw(RAW_COLUMNS)}, business_id::pg_catalog.text as business_id
                from only public.audit_logs
                where business_id operator(pg_catalog.=) ${ctx.businessId}::pg_catalog.uuid
                  and seq operator(pg_catalog.>) ${afterSeq}::pg_catalog.int8
                order by public.audit_logs.seq using operator(pg_catalog.<) limit ${PAGE}`,
          )
        ).rows,
      'business',
      knownHead,
    );
  });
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

/**
 * Checks the whole platform chain as verifyAuditChain() checks a business's, in its own
 * transaction. Needs app_platform.
 */
export async function verifyPlatformAuditChain(
  db: Database,
  knownHead?: KnownHead,
): Promise<AuditChainResult> {
  checkKnownHead(knownHead);
  // A transaction of the caller's is joined through a savepoint that drizzle releases, so undone()
  // is what restores the caller's search_path.
  return db.transaction((tx) =>
    undone(tx, async () => {
      if (!(await tableIsAsBuilt(tx, 'platform_audit_logs', PLATFORM_FACTS))) return SCHEMA_CHANGED;
      return verifyRows(
        async (afterSeq) =>
          (
            await tx.execute<RawChainRow & Record<string, unknown>>(
              sql`select ${sql.raw(RAW_COLUMNS)} from only public.platform_audit_logs
                where seq operator(pg_catalog.>) ${afterSeq}::pg_catalog.int8
                order by public.platform_audit_logs.seq using operator(pg_catalog.<)
                limit ${PAGE}`,
            )
          ).rows,
        'platform',
        knownHead,
      );
    }),
  );
}
