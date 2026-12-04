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
import { and, asc, eq, ne, sql } from 'drizzle-orm';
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
   * must not keep them. A result or error of `fn` that contains the secret is withheld.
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
   * re-wrap is audited (`vault.rewrap`). Idempotent: a second run re-wraps nothing. This is the
   * function the rotation job calls, once per business.
   */
  rotate(db: Database, businessId: string, options: RotateOptions): Promise<{ rewrapped: number }>;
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

/** How deep containsSecret() follows nested objects. */
const LEAK_CHECK_DEPTH = 8;

/**
 * True when `value` (a result or a thrown error of an adapter) holds the secret's bytes: in a
 * string, in binary data, or anywhere in its own properties, an error's message, stack and cause,
 * and a Map's or Set's entries, to LEAK_CHECK_DEPTH levels. Fails closed: a value whose properties
 * cannot be read (a throwing getter) counts as holding it.
 */
function containsSecret(
  value: unknown,
  secret: Buffer,
  seen = new Set<object>(),
  depth = 0,
): boolean {
  if (secret.length < LEAK_CHECK_FROM || depth > LEAK_CHECK_DEPTH) return false;
  if (typeof value === 'string') return Buffer.from(value, 'utf8').includes(secret);
  if (typeof value !== 'object' || value === null || seen.has(value)) return false;
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).includes(secret);
  }
  if (value instanceof ArrayBuffer) return Buffer.from(value).includes(secret);
  let children: unknown[];
  try {
    children = Object.values(value);
    if (value instanceof Error) children.push(value.message, value.stack, value.cause);
    if (value instanceof Map) children.push(...value.keys(), ...value.values());
    if (value instanceof Set) children.push(...value.values());
  } catch {
    return true;
  }
  return children.some((child) => containsSecret(child, secret, seen, depth + 1));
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
      const values = {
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
            ? await ctx.tx
                .insert(vaultSecrets)
                .values({
                  businessId: ctx.businessId,
                  provider: request.provider,
                  purpose: request.purpose,
                  ...values,
                })
                .returning(infoColumns)
            : await ctx.tx
                .update(vaultSecrets)
                .set({ ...values, createdAt: sql`now()`, rotatedAt: null })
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

    // 3. The one adapter call. The secret is zeroed when it settles, whatever the outcome.
    try {
      let result: T;
      try {
        result = await fn(secret);
      } catch (error) {
        if (containsSecret(error, secret)) throw new VaultError('secret_leak');
        throw error;
      }
      if (containsSecret(result, secret)) throw new VaultError('secret_leak');
      return result;
    } finally {
      zero(secret);
    }
  }

  async function list(ctx: TenantContext): Promise<SecretInfo[]> {
    return ctx.tx
      .select(infoColumns)
      .from(vaultSecrets)
      .where(eq(vaultSecrets.businessId, ctx.businessId))
      .orderBy(asc(vaultSecrets.provider), asc(vaultSecrets.purpose));
  }

  async function rotateBatch(
    ctx: TenantContext,
    actor: VaultActor,
    limit: number,
  ): Promise<number> {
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
      .where(and(eq(vaultSecrets.businessId, ctx.businessId), ne(vaultSecrets.kekId, target)))
      .orderBy(asc(vaultSecrets.id))
      .limit(limit)
      .for('update');
    for (const r of rows) {
      const context = checkContext({
        businessId: ctx.businessId,
        provider: r.provider,
        purpose: r.purpose,
        version: r.version,
      });
      const next = await keyProvider.rewrap(
        { wrappedKey: r.wrappedKey, kekId: r.kekId },
        target,
        context,
      );
      if (next.kekId !== target) throw new VaultError('key_provider_failed', 'rewrap_kek');
      const updated = await ctx.tx
        .update(vaultSecrets)
        .set({ wrappedKey: next.wrappedKey, kekId: next.kekId, rotatedAt: sql`now()` })
        .where(and(eq(vaultSecrets.id, r.id), eq(vaultSecrets.kekId, r.kekId)))
        .returning({ id: vaultSecrets.id });
      if (updated.length !== 1) throw new VaultError('conflict');
    }
    // The audit entries last, to keep the chain lock short (ARCHITECTURE §12).
    for (const r of rows) await audit(ctx, auditEntry('vault.rewrap', r.id, actor));
    return rows.length;
  }

  async function rotate(
    db: Database,
    businessId: string,
    rotateOptions: RotateOptions,
  ): Promise<{ rewrapped: number }> {
    const batchSize = rotateOptions.batchSize ?? 100;
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
      throw new VaultError('invalid_input', 'batch_size');
    }
    let rewrapped = 0;
    for (;;) {
      const n = await withBusiness(db, businessId, (ctx) =>
        rotateBatch(ctx, rotateOptions.actor, batchSize),
      );
      rewrapped += n;
      if (n < batchSize) return { rewrapped };
    }
  }

  return { store, use, list, rotate };
}
