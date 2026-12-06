// The credentials vault (ARCHITECTURE §8, GUARDRAILS §2.2). Business secrets are sealed with
// envelope encryption and stored in `vault_secrets`; they are opened only here, only for the length
// of one adapter call (`use`), and only for a (caller, provider, purpose) on the allow-list. Every
// decrypt is audited, and the audit entry is committed before the secret is decrypted: if it cannot
// be written, nothing is decrypted.
import {
  audit,
  schema,
  withBusiness,
  type AuditEntry,
  type Database,
  type TenantContext,
} from '@platform/db';
import { and, asc, eq, gt, ne, sql } from 'drizzle-orm';
import { VaultError } from './errors.js';
import { MAX_SECRET_BYTES, newDataKey, open, seal, zero } from './envelope.js';
import { aadOf, checkContext, CODE, type KeyContext, type KeyProvider } from './key-provider.js';

const { vaultSecrets } = schema;

/**
 * A caller: the adapter that uses a secret, as a dotted code (`payments.stripe`). Its format is the
 * audit log's `reference` format too, where each decrypt records it.
 */
const CALLER = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const MAX_CALLER = 128;

/** One allow-list entry: `caller` may store and use the secret of `provider` for `purpose`. */
export interface VaultAccess {
  readonly caller: string;
  readonly provider: string;
  readonly purpose: string;
}

/** Who acts, as the audit log records it (a system job, a user, platform staff). */
export type VaultActor = AuditEntry['actor'];

export interface SecretRequest extends VaultAccess {
  readonly actor: VaultActor;
}

/** What may be shown about a stored secret: never the secret, its ciphertext or its keys. */
export interface SecretInfo {
  readonly id: string;
  readonly provider: string;
  readonly purpose: string;
  readonly version: number;
  /** The last 4 characters, or null for a secret too short to show any (SHOW_LAST4_FROM). */
  readonly last4: string | null;
  readonly kekId: string;
  readonly createdAt: Date;
  readonly rotatedAt: Date | null;
}

/**
 * A secret shorter than this shows no last 4 characters: 4 of fewer than 12 would reveal a third
 * or more of it. (Default pending a product-lead ruling; the PR lists the question.)
 */
export const SHOW_LAST4_FROM = 12;

export interface RotateResult {
  readonly rewrapped: number;
  /** Rows left under an old KEK because the key provider could not re-wrap them. */
  readonly failed: number;
}

export interface RotateOptions {
  readonly actor: VaultActor;
  /** Secrets re-wrapped per transaction (1 to 1000, default 100). */
  readonly batchSize?: number;
}

export interface Vault {
  /**
   * Seals `secret` and stores it as the business's secret for `provider` and `purpose`, replacing
   * any earlier one in place (version + 1). Runs in the caller's transaction and audits
   * `vault.store` as its last statement.
   */
  store(ctx: TenantContext, request: SecretRequest, secret: string): Promise<SecretInfo>;
  /**
   * Decrypts the business's secret for `provider` and `purpose` and hands it to `fn`, the one
   * adapter call that needs it. In order: the allow-list is checked; the row is read and
   * `vault.decrypt` is audited in a transaction of its own, which commits; only then is the data
   * key unwrapped and the secret decrypted. The secret's bytes are zeroed when `fn` settles, so `fn`
   * must not keep them. A result or error of `fn` found to contain the secret is withheld: a
   * best-effort check against an adapter's honest mistakes (containsSecret), not a guarantee.
   */
  use<T>(
    db: Database,
    businessId: string,
    request: SecretRequest,
    fn: (secret: Buffer) => Promise<T>,
  ): Promise<T>;
  /** What the dashboard may show about the business's secrets (no decrypt, nothing secret). */
  list(ctx: TenantContext): Promise<SecretInfo[]>;
  /**
   * Re-wraps every data key of the business that is not under the key provider's current KEK, in
   * batches of one transaction each, without touching a ciphertext, nonce or version. Each
   * re-wrap is audited (`vault.rewrap`). A row the key provider cannot re-wrap (a KEK it was not
   * given, a damaged wrapped key) is left as it is, audited (`vault.rewrap_failed`) and counted,
   * and the run goes on: the job alerts on `failed`. Idempotent: a second run re-wraps nothing.
   * This is the function the rotation job calls, once per business.
   */
  rotate(db: Database, businessId: string, options: RotateOptions): Promise<RotateResult>;
}

export interface VaultOptions {
  readonly keyProvider: KeyProvider;
  /** The (caller, provider, purpose) triples that may store and use secrets. */
  readonly access: readonly VaultAccess[];
}

function accessKey(a: VaultAccess): string {
  return `${a.caller}|${a.provider}|${a.purpose}`;
}

function checkAccessEntry(a: VaultAccess): void {
  if (typeof a.caller !== 'string' || !CALLER.test(a.caller) || a.caller.length > MAX_CALLER) {
    throw new VaultError('invalid_input', 'caller');
  }
  if (typeof a.provider !== 'string' || !CODE.test(a.provider)) {
    throw new VaultError('invalid_input', 'provider');
  }
  if (typeof a.purpose !== 'string' || !CODE.test(a.purpose)) {
    throw new VaultError('invalid_input', 'purpose');
  }
}

/**
 * Below this many bytes a secret is not searched for in an adapter's result or error: a short
 * string turns up by chance in ordinary text, so the check would refuse honest results.
 */
const LEAK_CHECK_FROM = 8;

/** How deep containsSecret() follows nested values; anything deeper counts as holding the secret. */
const LEAK_CHECK_DEPTH = 32;

/** The part of a base64 text that does not depend on the bytes around it (none if too short). */
function base64Cores(secret: Buffer): string[] {
  const cores: string[] = [];
  for (const lead of [0, 1, 2]) {
    const padded = Buffer.concat([Buffer.alloc(lead), secret]);
    const text = padded.toString('base64');
    zero(padded);
    // The first 4 characters mix in the lead bytes; the last 4 the bytes after the secret.
    const core = text.slice(lead === 0 ? 0 : 4, -4);
    if (core.length >= 8) cores.push(core, core.replaceAll('+', '-').replaceAll('/', '_'));
  }
  return cores;
}

/**
 * The forms of the secret an adapter's result or error is searched for: its bytes, hex (either
 * case), base64 and base64url at any alignment (so `Basic base64(user:secret)` is found too), and
 * URL-encoded. The Buffers are zeroed after the call; the JavaScript strings made on the way (as
 * for any string) cannot be, and stay until the garbage collector reuses their memory.
 */
function leakForms(secret: Buffer): Buffer[] {
  if (secret.length < LEAK_CHECK_FROM) return [];
  const text = secret.toString('utf8');
  const forms = [
    secret,
    Buffer.from(secret.toString('hex'), 'utf8'),
    Buffer.from(secret.toString('hex').toUpperCase(), 'utf8'),
    ...base64Cores(secret).map((core) => Buffer.from(core, 'utf8')),
  ];
  const encoded = encodeURIComponent(text);
  if (encoded !== text) forms.push(Buffer.from(encoded, 'utf8'));
  return forms;
}

/**
 * True when `value` (a result or a thrown error of an adapter) holds the secret in one of
 * `forms`: in a string, in binary data, or in any own property of an object or a function
 * (non-enumerable and symbol-keyed ones too, so an AggregateError's errors, an error's message,
 * stack and cause, and an HTTP client instance's defaults), a Map's or Set's entries, a URL, and
 * the URL and headers of a Request or Response, to LEAK_CHECK_DEPTH levels.
 *
 * Fails closed: a value deeper than that, one whose properties cannot be read (a throwing getter),
 * and a Request with a body (which cannot be read here) count as holding it. A Response's body is
 * the provider's reply, so it is not.
 *
 * Best effort: it is a net for an adapter's honest mistakes, not a guarantee. It does not see a
 * closure's variables, private fields, a Proxy's hidden state, a WeakMap's values, getters defined
 * on a class rather than on the object, a part of the secret, or other encodings; for a secret of
 * fewer than 12 bytes some base64 alignments are too short to search. Those stay review's duty.
 */
function containsSecret(
  value: unknown,
  forms: readonly Buffer[],
  seen = new Set<object>(),
  depth = 0,
): boolean {
  if (forms.length === 0) return false;
  const holds = (bytes: Buffer) => forms.some((form) => bytes.includes(form));
  if (typeof value === 'string') return holds(Buffer.from(value, 'utf8'));
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false;
  if (seen.has(value)) return false;
  if (depth > LEAK_CHECK_DEPTH) return true;
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    return holds(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  if (value instanceof ArrayBuffer || value instanceof SharedArrayBuffer) {
    return holds(Buffer.from(value));
  }
  const children: unknown[] = [];
  try {
    if (value instanceof URL) children.push(value.href);
    if (value instanceof Headers) children.push(...[...value.entries()].flat());
    if (value instanceof Request && value.body !== null) return true;
    if (value instanceof Request || value instanceof Response) {
      children.push(value.url, value.headers);
    }
    if (value instanceof Map) children.push(...value.keys(), ...value.values());
    if (value instanceof Set) children.push(...value.values());
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined) continue;
      children.push('value' in descriptor ? descriptor.value : Reflect.get(value, key));
    }
  } catch {
    return true;
  }
  return children.some((child) => containsSecret(child, forms, seen, depth + 1));
}

const infoColumns = {
  id: vaultSecrets.id,
  provider: vaultSecrets.provider,
  purpose: vaultSecrets.purpose,
  version: vaultSecrets.version,
  last4: vaultSecrets.last4,
  kekId: vaultSecrets.kekId,
  createdAt: vaultSecrets.createdAt,
  rotatedAt: vaultSecrets.rotatedAt,
};

interface SealedValues {
  readonly ciphertext: Buffer;
  readonly nonce: Buffer;
  readonly wrappedKey: Buffer;
  readonly kekId: string;
  readonly version: number;
  readonly last4: string | null;
}

/**
 * Adds a business's first secret for a provider and purpose. Plain SQL naming only the columns
 * app_user may insert: the id and the times are the database's (the ORM would name them all, as
 * `default`, which needs a grant on each).
 */
async function insertRow(
  ctx: TenantContext,
  request: VaultAccess,
  v: SealedValues,
): Promise<SecretInfo[]> {
  const { rows } = await ctx.tx.execute<{ id: string }>(sql`
    insert into vault_secrets (business_id, provider, purpose, ciphertext, nonce, wrapped_key,
                               kek_id, version, last4)
    values (${ctx.businessId}, ${request.provider}, ${request.purpose}, ${v.ciphertext},
            ${v.nonce}, ${v.wrappedKey}, ${v.kekId}, ${v.version}, ${v.last4})
    returning id`);
  const [inserted] = rows;
  if (inserted === undefined) return [];
  return ctx.tx.select(infoColumns).from(vaultSecrets).where(eq(vaultSecrets.id, inserted.id));
}

function last4Of(secret: string): string | null {
  const chars = Array.from(secret);
  return chars.length < SHOW_LAST4_FROM ? null : chars.slice(-4).join('');
}

function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error, i = 0; e && i < 5; e = (e as { cause?: unknown }).cause, i++) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

export function createVault(options: VaultOptions): Vault {
  const { keyProvider } = options;
  const allowed = new Set<string>();
  for (const entry of options.access) {
    checkAccessEntry(entry);
    const key = accessKey(entry);
    if (allowed.has(key)) throw new VaultError('invalid_input', 'duplicate_access');
    allowed.add(key);
  }

  function authorise(request: VaultAccess): void {
    checkAccessEntry(request);
    if (!allowed.has(accessKey(request))) throw new VaultError('forbidden');
  }

  function auditEntry(action: string, id: string, actor: VaultActor, caller?: string): AuditEntry {
    return {
      actor,
      action,
      subject: { type: 'vault_secret', id },
      ...(caller === undefined ? {} : { meta: { reference: caller } }),
    };
  }

  async function store(
    ctx: TenantContext,
    request: SecretRequest,
    secret: string,
  ): Promise<SecretInfo> {
    authorise(request);
    if (typeof secret !== 'string') throw new VaultError('invalid_input', 'secret');
    const plaintext = Buffer.from(secret, 'utf8');
    const dataKey = newDataKey();
    try {
      if (plaintext.length < 1 || plaintext.length > MAX_SECRET_BYTES) {
        throw new VaultError('invalid_input', 'secret');
      }
      const [existing] = await ctx.tx
        .select({ id: vaultSecrets.id, version: vaultSecrets.version })
        .from(vaultSecrets)
        .where(
          and(
            eq(vaultSecrets.businessId, ctx.businessId),
            eq(vaultSecrets.provider, request.provider),
            eq(vaultSecrets.purpose, request.purpose),
          ),
        )
        .for('update');
      const context = checkContext({
        businessId: ctx.businessId,
        provider: request.provider,
        purpose: request.purpose,
        version: existing === undefined ? 1 : existing.version + 1,
      });
      const sealed = seal(plaintext, aadOf(context), dataKey);
      const wrapped = await keyProvider.wrap(dataKey, context);
      const values: SealedValues = {
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        wrappedKey: wrapped.wrappedKey,
        kekId: wrapped.kekId,
        version: context.version,
        last4: last4Of(secret),
      };
      let rows: SecretInfo[];
      try {
        rows =
          existing === undefined
            ? await insertRow(ctx, request, values)
            : await ctx.tx
                .update(vaultSecrets)
                .set(values)
                .where(
                  and(eq(vaultSecrets.id, existing.id), eq(vaultSecrets.version, existing.version)),
                )
                .returning(infoColumns);
      } catch (error) {
        if (isUniqueViolation(error)) throw new VaultError('conflict');
        throw error;
      }
      const [row] = rows;
      if (row === undefined) throw new VaultError('conflict');
      await audit(ctx, auditEntry('vault.store', row.id, request.actor, request.caller));
      return row;
    } finally {
      zero(plaintext);
      zero(dataKey);
    }
  }

  async function use<T>(
    db: Database,
    businessId: string,
    request: SecretRequest,
    fn: (secret: Buffer) => Promise<T>,
  ): Promise<T> {
    authorise(request);
    // 1. Read the sealed row and audit the decrypt, in a transaction that commits before anything
    //    is decrypted. A failed audit write rolls it back and ends the call here.
    let auditFailure: { error: unknown } | undefined;
    let row;
    try {
      row = await withBusiness(db, businessId, async (ctx) => {
        const [found] = await ctx.tx
          .select({
            id: vaultSecrets.id,
            ciphertext: vaultSecrets.ciphertext,
            nonce: vaultSecrets.nonce,
            wrappedKey: vaultSecrets.wrappedKey,
            kekId: vaultSecrets.kekId,
            version: vaultSecrets.version,
          })
          .from(vaultSecrets)
          .where(
            and(
              eq(vaultSecrets.businessId, ctx.businessId),
              eq(vaultSecrets.provider, request.provider),
              eq(vaultSecrets.purpose, request.purpose),
            ),
          );
        if (found === undefined) throw new VaultError('not_found');
        try {
          await audit(ctx, auditEntry('vault.decrypt', found.id, request.actor, request.caller));
        } catch (error) {
          auditFailure = { error };
          throw error;
        }
        return found;
      });
    } catch (error) {
      if (auditFailure !== undefined && auditFailure.error === error) {
        throw new VaultError('audit_failed', undefined, error);
      }
      throw error;
    }

    // 2. The audit entry is committed: unwrap the data key and open the secret.
    const context: KeyContext = {
      businessId: businessId.toLowerCase(),
      provider: request.provider,
      purpose: request.purpose,
      version: row.version,
    };
    const aad = aadOf(context);
    let secret: Buffer;
    const dataKey = await keyProvider.unwrap(
      { wrappedKey: row.wrappedKey, kekId: row.kekId },
      context,
    );
    try {
      secret = open({ ciphertext: row.ciphertext, nonce: row.nonce }, aad, dataKey);
    } finally {
      zero(dataKey);
    }

    // 3. The one adapter call. The secret, and the leak check's Buffers, are zeroed when it
    //    settles, whatever the outcome (the check's strings cannot be: see leakForms).
    const forms = leakForms(secret);
    try {
      let result: T;
      try {
        result = await fn(secret);
      } catch (error) {
        if (containsSecret(error, forms)) throw new VaultError('secret_leak');
        throw error;
      }
      if (containsSecret(result, forms)) throw new VaultError('secret_leak');
      return result;
    } finally {
      zero(secret);
      for (const form of forms) zero(form);
    }
  }

  async function list(ctx: TenantContext): Promise<SecretInfo[]> {
    return ctx.tx
      .select(infoColumns)
      .from(vaultSecrets)
      .where(eq(vaultSecrets.businessId, ctx.businessId))
      .orderBy(asc(vaultSecrets.provider), asc(vaultSecrets.purpose));
  }

  interface Batch {
    readonly seen: number;
    readonly lastId: string | undefined;
    readonly rewrapped: number;
    readonly failed: number;
  }

  /**
   * One batch: the next `limit` rows after `after` (by id) not under the current KEK, re-wrapped in
   * one transaction. A row the key provider cannot re-wrap is skipped and audited; the batches
   * walk forward by id, so a skipped row is never fetched again in the same run.
   */
  async function rotateBatch(
    ctx: TenantContext,
    actor: VaultActor,
    limit: number,
    after: string | undefined,
  ): Promise<Batch> {
    const target = keyProvider.currentKekId;
    const rows = await ctx.tx
      .select({
        id: vaultSecrets.id,
        provider: vaultSecrets.provider,
        purpose: vaultSecrets.purpose,
        version: vaultSecrets.version,
        wrappedKey: vaultSecrets.wrappedKey,
        kekId: vaultSecrets.kekId,
      })
      .from(vaultSecrets)
      .where(
        and(
          eq(vaultSecrets.businessId, ctx.businessId),
          ne(vaultSecrets.kekId, target),
          after === undefined ? undefined : gt(vaultSecrets.id, after),
        ),
      )
      .orderBy(asc(vaultSecrets.id))
      .limit(limit)
      .for('update');
    const done: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    for (const r of rows) {
      let next;
      try {
        const context = checkContext({
          businessId: ctx.businessId,
          provider: r.provider,
          purpose: r.purpose,
          version: r.version,
        });
        next = await keyProvider.rewrap(
          { wrappedKey: r.wrappedKey, kekId: r.kekId },
          target,
          context,
        );
        if (next.kekId !== target) throw new VaultError('key_provider_failed', 'rewrap_kek');
      } catch (error) {
        // The key provider refused this row (or its context is malformed): leave it, report it.
        if (!(error instanceof VaultError)) throw error;
        failed.push({ id: r.id, reason: error.code });
        continue;
      }
      const updated = await ctx.tx
        .update(vaultSecrets)
        .set({ wrappedKey: next.wrappedKey, kekId: next.kekId })
        .where(and(eq(vaultSecrets.id, r.id), eq(vaultSecrets.kekId, r.kekId)))
        .returning({ id: vaultSecrets.id });
      if (updated.length !== 1) throw new VaultError('conflict');
      done.push(r.id);
    }
    // The audit entries last, to keep the chain lock short (ARCHITECTURE §12).
    for (const id of done) await audit(ctx, auditEntry('vault.rewrap', id, actor));
    for (const f of failed) {
      await audit(ctx, {
        actor,
        action: 'vault.rewrap_failed',
        subject: { type: 'vault_secret', id: f.id },
        meta: { reason: f.reason },
      });
    }
    return {
      seen: rows.length,
      lastId: rows.at(-1)?.id,
      rewrapped: done.length,
      failed: failed.length,
    };
  }

  async function rotate(
    db: Database,
    businessId: string,
    rotateOptions: RotateOptions,
  ): Promise<RotateResult> {
    const batchSize = rotateOptions.batchSize ?? 100;
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
      throw new VaultError('invalid_input', 'batch_size');
    }
    let rewrapped = 0;
    let failed = 0;
    let after: string | undefined;
    for (;;) {
      const batch = await withBusiness(db, businessId, (ctx) =>
        rotateBatch(ctx, rotateOptions.actor, batchSize, after),
      );
      rewrapped += batch.rewrapped;
      failed += batch.failed;
      after = batch.lastId;
      if (batch.seen < batchSize) return { rewrapped, failed };
    }
  }

  return { store, use, list, rotate };
}
