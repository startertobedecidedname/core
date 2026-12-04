// The KeyProvider interface (ARCHITECTURE §8): wraps and unwraps data keys under a key-encryption
// key (KEK) that never leaves the provider. Implementations: AwsKmsKeyProvider (staging and
// production) and DevKeyProvider (local and test only).
import { VaultError } from './errors.js';

/**
 * What a data key belongs to. The same four fields form the secret's AAD (envelope.ts), and the key
 * provider binds the wrapped data key to them too (KMS encryption context), so a wrapped key moved
 * to another secret's row fails to unwrap.
 */
export interface KeyContext {
  readonly businessId: string;
  readonly provider: string;
  readonly purpose: string;
  readonly version: number;
}

/** A data key wrapped under a KEK. */
export interface WrappedKey {
  readonly wrappedKey: Buffer;
  /** The KEK that wrapped it: a KMS key ARN, or a `dev:` id. */
  readonly kekId: string;
}

export interface KeyProvider {
  /** The KEK that new data keys are wrapped under, and that rotation re-wraps to. */
  readonly currentKekId: string;
  /** Wraps `dataKey` under the current KEK. Must not keep a reference to `dataKey`. */
  wrap(dataKey: Buffer, context: KeyContext): Promise<WrappedKey>;
  /**
   * Unwraps a data key. The caller owns the returned buffer and zeroes it after use, so return a
   * buffer that no one else reads.
   */
  unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Buffer>;
  /** Re-wraps a data key under `toKekId` without handing it to the caller (KMS ReEncrypt). */
  rewrap(wrapped: WrappedKey, toKekId: string, context: KeyContext): Promise<WrappedKey>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A provider or purpose code. Never contains the `|` that separates the AAD's fields. */
export const CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** Throws unless every field of `context` is in its format; returns it. */
export function checkContext(context: KeyContext): KeyContext {
  if (typeof context.businessId !== 'string' || !UUID.test(context.businessId)) {
    throw new VaultError('invalid_input', 'business_id');
  }
  if (typeof context.provider !== 'string' || !CODE.test(context.provider)) {
    throw new VaultError('invalid_input', 'provider');
  }
  if (typeof context.purpose !== 'string' || !CODE.test(context.purpose)) {
    throw new VaultError('invalid_input', 'purpose');
  }
  if (!Number.isSafeInteger(context.version) || context.version < 1) {
    throw new VaultError('invalid_input', 'version');
  }
  return context;
}

/** The AAD: `business_id|provider|purpose|version` (ARCHITECTURE §8), as UTF-8 bytes. */
export function aadOf(context: KeyContext): Buffer {
  const c = checkContext(context);
  return Buffer.from(`${c.businessId}|${c.provider}|${c.purpose}|${String(c.version)}`, 'utf8');
}

/** The same fields as a KMS encryption context (string to string; not secret, logged by KMS). */
export function encryptionContextOf(context: KeyContext): Record<string, string> {
  const c = checkContext(context);
  return {
    business_id: c.businessId,
    provider: c.provider,
    purpose: c.purpose,
    version: String(c.version),
  };
}
