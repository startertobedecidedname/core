// Chain verification, computed in the application. The insert triggers hash each row inside the
// database (audit_log_digest, platform_audit_log_digest), but a verifier that called those functions
// would trust whoever owns them: the table owner can replace a function so that it returns the
// stored hash, then edit rows unseen. So the verifier reads each row's raw columns, rendered only by
// Postgres built-ins (to_char, the jsonb and uuid output functions), and recomputes SHA-256 here.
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
       * `anchor`: the row at the known head's seq no longer has the hash recorded for it. */
      readonly reason: 'gap' | 'link' | 'hash' | 'missing' | 'anchor';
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
export const RAW_COLUMNS = `seq::pg_catalog.text as seq, prev_hash, hash,
  pg_catalog.to_char(pg_catalog.timezone('UTC', at), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
  actor_type::pg_catalog.text as actor_type, actor_id::pg_catalog.text as actor_id, action,
  subject_type, subject_id, meta::pg_catalog.text as meta`;
