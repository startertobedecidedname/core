// AES-256-GCM with a fresh data key per secret (ARCHITECTURE §8). Internal to packages/vault: the
// package's entry point does not export it, and the vault-boundary census refuses any import of it
// from outside the package, so decrypting happens here only.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { VaultError } from './errors.js';

export const DATA_KEY_BYTES = 32; // AES-256
export const NONCE_BYTES = 12; // 96 bits, GCM's native nonce size
export const TAG_BYTES = 16; // the full 128-bit GCM tag
/** The largest secret the vault stores, in UTF-8 bytes (the table's ciphertext check matches). */
export const MAX_SECRET_BYTES = 16_384;
const ALGORITHM = 'aes-256-gcm';

/** A fresh random 256-bit data key, from the operating system's CSPRNG. */
export function newDataKey(): Buffer {
  return randomBytes(DATA_KEY_BYTES);
}

/** Overwrites `buffer` with zeros (the copies Node and OpenSSL keep internally are out of reach). */
export function zero(buffer: Uint8Array | undefined): void {
  buffer?.fill(0);
}

export interface Sealed {
  /** The ciphertext followed by the 16-byte tag. */
  readonly ciphertext: Buffer;
  readonly nonce: Buffer;
}

/** Encrypts `plaintext` under `dataKey` with a random nonce, binding `aad`. */
export function seal(plaintext: Buffer, aad: Buffer, dataKey: Buffer): Sealed {
  if (dataKey.length !== DATA_KEY_BYTES) throw new VaultError('invalid_input', 'data_key');
  if (plaintext.length < 1 || plaintext.length > MAX_SECRET_BYTES) {
    throw new VaultError('invalid_input', 'secret');
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, dataKey, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return { ciphertext, nonce };
}

/**
 * Decrypts and authenticates. Any wrong byte (ciphertext, tag, nonce, AAD or key) throws
 * `decrypt_failed`; the error carries no cause, since OpenSSL's message is all it would add.
 * The caller owns the returned buffer and zeroes it after use.
 */
export function open(sealed: Sealed, aad: Buffer, dataKey: Buffer): Buffer {
  const { ciphertext, nonce } = sealed;
  if (
    dataKey.length !== DATA_KEY_BYTES ||
    nonce.length !== NONCE_BYTES ||
    ciphertext.length <= TAG_BYTES
  ) {
    throw new VaultError('decrypt_failed');
  }
  const body = ciphertext.subarray(0, ciphertext.length - TAG_BYTES);
  const tag = ciphertext.subarray(ciphertext.length - TAG_BYTES);
  let first: Buffer | undefined;
  try {
    const decipher = createDecipheriv(ALGORITHM, dataKey, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    first = decipher.update(body);
    const last = decipher.final(); // throws when the tag does not verify
    const plaintext = Buffer.concat([first, last]);
    zero(last);
    return plaintext;
  } catch {
    throw new VaultError('decrypt_failed');
  } finally {
    // Unauthenticated output must never be used, and the authenticated copy is in `plaintext`.
    zero(first);
  }
}
