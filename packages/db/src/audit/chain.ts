// Chain verification, computed in the application. The insert triggers hash each row inside the
// database (audit_log_digest, platform_audit_log_digest), but a verifier that called those functions
// would trust whoever owns them: the table owner can replace a function so that it returns the
// stored hash, then edit rows unseen. So the verifier reads each row's raw columns, rendered only by
// Postgres built-ins (to_char, the jsonb, uuid and enum output functions), and recomputes SHA-256
// here.
//
// The table owner also controls what a SELECT on its table returns: a view or rule in the table's
// place, a cast on its own enum type, a policy that shows the verifier other rows, a child table, a
// column of another type, a dropped unique key. So before reading, the verifier locks the table
// against DDL until its transaction ends, pins search_path to pg_catalog, and checks the catalog
// (which only a superuser can forge) against the shape the migrations built: any difference is
// reported as `schema`, without reading a row.
//
// The canonical form, which both sides compute:
//   sha256_hex( prev_hash || '|' || <the row's fields as jsonb text> )
// jsonb text is what Postgres prints for a jsonb object: keys ordered by byte length, then bytewise;
// `"key": value` pairs joined by ", "; strings escaped as Postgres's escape_json escapes them.
// `at` is UTC with microseconds ('YYYY-MM-DD"T"HH24:MI:SS.US"Z"'). The platform chain adds the key
// "chain": "platform" and has no business_id, so no row hashes the same in both kinds of chain.
import { createHash } from 'node:crypto';

/** One row's recorded columns, as text, exactly as the database renders them. */
export interface RawChainRow {
  /** bigint as decimal text. */
  readonly seq: string;
  readonly prev_hash: string;
  readonly hash: string;
  /** uuid text; absent for the platform chain. */
  readonly business_id?: string;
  /** UTC, microseconds: 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'. */
  readonly at: string;
  readonly actor_type: string;
  readonly actor_id: string | null;
  readonly action: string;
  readonly subject_type: string;
  readonly subject_id: string;
  /** jsonb text (jsonb's own output). */
  readonly meta: string;
}

/** A JSON string as Postgres's escape_json writes it. */
export function pgJsonString(value: string): string {
  let out = '"';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** jsonb's key order: shorter keys (in bytes) first, then bytewise. */
function jsonbKeyOrder(a: string, b: string): number {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length - y.length || Buffer.compare(x, y);
}

/** An object as jsonb text. `fields` holds each value already rendered as JSON text. */
export function pgJsonObject(fields: Readonly<Record<string, string>>): string {
  const keys = Object.keys(fields).sort(jsonbKeyOrder);
  return `{${keys.map((k) => `${pgJsonString(k)}: ${fields[k] ?? 'null'}`).join(', ')}}`;
}

const SEQ = /^[1-9][0-9]{0,18}$/;

/** The hash a row must carry, recomputed from its raw columns. */
export function rowDigest(row: RawChainRow, chain: 'business' | 'platform'): string {
  if (!SEQ.test(row.seq)) return '';
  const nullable = (v: string | null) => (v === null ? 'null' : pgJsonString(v));
  const fields: Record<string, string> = {
    seq: row.seq,
    at: pgJsonString(row.at),
    actor_type: pgJsonString(row.actor_type),
    actor_id: nullable(row.actor_id),
    action: pgJsonString(row.action),
    subject_type: pgJsonString(row.subject_type),
    subject_id: pgJsonString(row.subject_id),
    meta: row.meta,
  };
  if (chain === 'platform') fields.chain = pgJsonString('platform');
  else fields.business_id = row.business_id === undefined ? 'null' : pgJsonString(row.business_id);
  return createHash('sha256')
    .update(`${row.prev_hash}|${pgJsonObject(fields)}`, 'utf8')
    .digest('hex');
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
       * `anchor`: the row at the known head's seq no longer has the hash recorded for it.
       * `schema`: the table is not the one the migrations built (brokenAt 0, nothing read). */
      readonly reason: 'gap' | 'link' | 'hash' | 'missing' | 'anchor' | 'schema';
    };

/** A head recorded outside the database earlier (P0-22). */
export interface KnownHead {
  readonly seq: number;
  readonly hash: string;
}

const HASH = /^[0-9a-f]{64}$/;

/** Throws unless `head` is a real head: a positive seq and a 64-hex hash. */
export function checkKnownHead(head: KnownHead | undefined): void {
  if (head === undefined) return;
  if (!Number.isSafeInteger(head.seq) || head.seq < 1 || !HASH.test(head.hash)) {
    throw new TypeError('a known head is a positive seq and a 64-character hex hash');
  }
}

export const PAGE = 1000;

/**
 * Walks a chain in seq order, `fetchPage(afterSeq)` returning up to PAGE rows at a time: numbering
 * from 1 with no gap, each row linked to the one before it, each hash recomputed from the row, and,
 * given a known head, that the chain still reaches it with the same hash.
 */
export async function verifyRows(
  fetchPage: (afterSeq: number) => Promise<readonly RawChainRow[]>,
  chain: 'business' | 'platform',
  knownHead?: KnownHead,
): Promise<AuditChainResult> {
  checkKnownHead(knownHead);
  let expected = 1;
  let previous = '';
  let rows = 0;
  let hashAtHead: string | undefined;
  for (;;) {
    const page = await fetchPage(expected - 1);
    for (const r of page) {
      rows += 1;
      const seq = Number(r.seq);
      if (seq !== expected) return { ok: false, rows, brokenAt: expected, reason: 'gap' };
      if (r.prev_hash !== previous) return { ok: false, rows, brokenAt: seq, reason: 'link' };
      if (rowDigest(r, chain) !== r.hash) return { ok: false, rows, brokenAt: seq, reason: 'hash' };
      if (seq === knownHead?.seq) hashAtHead = r.hash;
      previous = r.hash;
      expected += 1;
    }
    if (page.length < PAGE) break;
  }
  if (knownHead && knownHead.seq > rows) {
    return { ok: false, rows, brokenAt: rows + 1, reason: 'missing' };
  }
  if (knownHead && hashAtHead !== knownHead.hash) {
    return { ok: false, rows, brokenAt: knownHead.seq, reason: 'anchor' };
  }
  return { ok: true, rows };
}

/**
 * The SELECT list that renders a row's columns with Postgres built-ins only (schema-qualified, so
 * no object in another schema can stand in for them).
 */
// actor_type is read as is: the driver receives the enum's own output text. A cast to text would
// look up pg_cast, where the owner of the enum type may add its own cast.
export const RAW_COLUMNS = `seq::pg_catalog.text as seq, prev_hash, hash,
  pg_catalog.to_char(pg_catalog.timezone('UTC', at), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
  actor_type, actor_id::pg_catalog.text as actor_id, action,
  subject_type, subject_id, meta::pg_catalog.text as meta`;

/** What the catalog says about an audit table: everything that can change what a SELECT returns. */
export interface TableFacts {
  readonly relkind: string | null;
  readonly rules: boolean;
  readonly children: boolean;
  readonly columns: string | null;
  readonly keys: string | null;
  readonly policies: string | null;
  readonly casts: boolean;
  readonly labels: string | null;
  /** CHECK constraints: what a new row may hold. */
  readonly checks: string | null;
  /** Triggers, each with its function's fingerprint: how a new row is numbered and hashed. */
  readonly triggers: string | null;
  /** The fingerprints of the functions the checks and triggers call. */
  readonly functions: string | null;
}

/** A function's fingerprint: its body's md5, security, settings, owner and volatility. */
const fingerprint = (p: string) =>
  `pg_catalog.md5(${p}.prosrc) || ' ' || ${p}.prosecdef::text || ' ' ||
   coalesce(${p}.proconfig::text, '-') || ' ' || ${p}.proowner::pg_catalog.regrole::text || ' ' ||
   ${p}.provolatile::text`;

/**
 * The statements that prepare a verifier's transaction and read `table`'s facts: run in order, in
 * one transaction, before any row is read. `table` is a constant of this module's callers.
 */
export function factStatements(table: 'audit_logs' | 'platform_audit_logs'): {
  lock: string;
  searchPath: string;
  facts: string;
} {
  const t = `'public.${table}'::pg_catalog.regclass`;
  const enumType = `'public.audit_actor_type'::pg_catalog.regtype`;
  const called =
    table === 'audit_logs'
      ? `'public.audit_meta_ok'::pg_catalog.regproc, 'public.audit_log_digest'::pg_catalog.regproc`
      : `'public.audit_meta_ok'::pg_catalog.regproc, 'public.platform_audit_log_digest'::pg_catalog.regproc`;
  return {
    // ACCESS SHARE (what SELECT takes) blocks every ALTER, CREATE POLICY, CREATE RULE and DROP on
    // the table until this transaction ends.
    lock: `lock table only public.${table} in access share mode`,
    searchPath: 'set local search_path = pg_catalog',
    facts: `select
      (select c.relkind::text from pg_catalog.pg_class c where c.oid = ${t}) as relkind,
      exists (select 1 from pg_catalog.pg_rewrite r where r.ev_class = ${t}) as rules,
      exists (select 1 from pg_catalog.pg_inherits i where i.inhparent = ${t}) as children,
      (select pg_catalog.string_agg(a.attname || ' ' ||
              pg_catalog.format_type(a.atttypid, a.atttypmod) || ' ' || a.attgenerated::text ||
              ' ' || a.attcollation::pg_catalog.regcollation::text, ', ' order by a.attnum)
         from pg_catalog.pg_attribute a
        where a.attrelid = ${t} and a.attnum > 0 and not a.attisdropped) as columns,
      (select pg_catalog.string_agg(pg_catalog.pg_get_constraintdef(k.oid), ', ' order by k.conname)
         from pg_catalog.pg_constraint k
         join pg_catalog.pg_index x on x.indexrelid = k.conindid
        where k.conrelid = ${t} and k.contype in ('u', 'p') and x.indisvalid) as keys,
      (select pg_catalog.string_agg(p.polname || ' ' || p.polpermissive::text || ' ' ||
              p.polcmd::text || ' ' || p.polroles::pg_catalog.regrole[]::text || ' ' ||
              coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '-') || ' ' ||
              coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), '-'),
              ' | ' order by p.polname)
         from pg_catalog.pg_policy p where p.polrelid = ${t}) as policies,
      exists (select 1 from pg_catalog.pg_cast c
               where c.castsource = ${enumType} or c.casttarget = ${enumType}) as casts,
      (select pg_catalog.string_agg(e.enumlabel::text, ',' order by e.enumsortorder)
         from pg_catalog.pg_enum e where e.enumtypid = ${enumType}) as labels,
      (select pg_catalog.string_agg(k.conname || ' ' || pg_catalog.pg_get_constraintdef(k.oid),
              ' | ' order by k.conname)
         from pg_catalog.pg_constraint k
        where k.conrelid = ${t} and k.contype = 'c') as checks,
      (select pg_catalog.string_agg(g.tgname || ' ' || g.tgenabled::text || ' ' ||
              g.tgtype::text || ' ' || p.oid::pg_catalog.regprocedure::text || ' ' ||
              ${fingerprint('p')}, ' | ' order by g.tgname)
         from pg_catalog.pg_trigger g join pg_catalog.pg_proc p on p.oid = g.tgfoid
        where g.tgrelid = ${t} and not g.tgisinternal) as triggers,
      (select pg_catalog.string_agg(p.oid::pg_catalog.regprocedure::text || ' ' ||
              ${fingerprint('p')}, ' | ' order by p.proname)
         from pg_catalog.pg_proc p where p.oid in (${called})) as functions`,
  };
}

/** True if `facts` are exactly `expected`: no cast on the enum, no rule, no child table. */
export function factsMatch(facts: TableFacts | undefined, expected: TableFacts): boolean {
  return facts !== undefined && JSON.stringify(facts) === JSON.stringify(expected);
}
