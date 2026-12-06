// Test doubles for the vault's tests. Every key here is random per run; nothing is a real secret.
import {
  DecryptCommand,
  EncryptCommand,
  type ReEncryptCommand,
  type DecryptCommandOutput,
  type EncryptCommandOutput,
  type ReEncryptCommandOutput,
} from '@aws-sdk/client-kms';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { KmsClient } from '../src/aws-kms-key-provider.js';
import { DevKeyProvider } from '../src/dev-key-provider.js';
import type { KeyContext, KeyProvider, WrappedKey } from '../src/key-provider.js';

export const TEST_ENV = { NODE_ENV: 'test' } as const;

/** A dev provider over fresh random KEKs. */
export function devProvider(
  current = 'dev:one',
  ids: readonly string[] = ['dev:one'],
  keks: Record<string, Buffer> = Object.fromEntries(ids.map((id) => [id, randomBytes(32)])),
): { provider: DevKeyProvider; keks: Record<string, Buffer> } {
  return { provider: new DevKeyProvider({ keks, currentKekId: current, env: TEST_ENV }), keks };
}

/**
 * Records every data key that passes through: the buffers handed to wrap() and the buffers that
 * unwrap() returns (the same objects the vault holds), so a test can check they were zeroed.
 */
export class SpyProvider implements KeyProvider {
  readonly wrapped: Buffer[] = [];
  readonly unwrapped: Buffer[] = [];
  unwrapCalls = 0;
  constructor(readonly inner: KeyProvider) {}
  get currentKekId(): string {
    return this.inner.currentKekId;
  }
  wrap(dataKey: Buffer, context: KeyContext): Promise<WrappedKey> {
    this.wrapped.push(dataKey);
    return this.inner.wrap(dataKey, context);
  }
  async unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Buffer> {
    this.unwrapCalls++;
    const key = await this.inner.unwrap(wrapped, context);
    this.unwrapped.push(key);
    return key;
  }
  rewrap(wrapped: WrappedKey, toKekId: string, context: KeyContext): Promise<WrappedKey> {
    return this.inner.rewrap(wrapped, toKekId, context);
  }
}

/**
 * A provider that does not bind the wrapped key to the context: the wrapped key is the data key
 * itself. Only for tests that must reach the data envelope's own AAD check, which a real provider
 * would otherwise pre-empt by refusing to unwrap.
 */
export class UnboundProvider implements KeyProvider {
  readonly currentKekId = 'test:unbound';
  wrap(dataKey: Buffer): Promise<WrappedKey> {
    return Promise.resolve({ wrappedKey: Buffer.from(dataKey), kekId: this.currentKekId });
  }
  unwrap(wrapped: WrappedKey): Promise<Buffer> {
    return Promise.resolve(Buffer.from(wrapped.wrappedKey));
  }
  rewrap(wrapped: WrappedKey): Promise<WrappedKey> {
    return Promise.resolve(wrapped);
  }
}

export const ARN_1 = 'arn:aws:kms:eu-west-1:111122223333:key/00000000-0000-4000-8000-00000000aaa1';
export const ARN_2 = 'arn:aws:kms:eu-west-1:111122223333:key/00000000-0000-4000-8000-00000000aaa2';

class KmsError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/** The encryption context as AAD: its JSON with sorted keys (the fake's own format). */
function contextAad(context: Record<string, string> | undefined): Buffer {
  const c = context ?? {};
  return Buffer.from(
    JSON.stringify(
      Object.keys(c)
        .sort()
        .map((k) => [k, c[k]]),
    ),
    'utf8',
  );
}

/**
 * A fake KMS behind the SDK's own command classes. A ciphertext blob is the key's index, a nonce,
 * the AES-GCM ciphertext and its tag, with the encryption context as AAD. Like KMS: Decrypt with a
 * KeyId that did not encrypt the blob fails with IncorrectKeyException, a different context with
 * InvalidCiphertextException, and every answer names the key ARN.
 */
export class FakeKms implements KmsClient {
  readonly arns: string[];
  readonly #keys: Buffer[];
  readonly sent: (EncryptCommand | DecryptCommand | ReEncryptCommand)[] = [];
  /** Thrown by the next send(), once. */
  failNext: Error | undefined;
  /** Replaces the KeyId of every answer, to test that the provider checks it. */
  answerKeyId: string | undefined;

  constructor(arns: readonly string[] = [ARN_1, ARN_2]) {
    this.arns = [...arns];
    this.#keys = arns.map(() => randomBytes(32));
  }

  static error(name: string, message: string): Error {
    return new KmsError(name, message);
  }

  #encrypt(index: number, plaintext: Uint8Array, context?: Record<string, string>): Uint8Array {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', must(this.#keys[index]), nonce);
    cipher.setAAD(contextAad(context));
    return Buffer.concat([
      Buffer.from([index]),
      nonce,
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }

  #decrypt(
    blob: Uint8Array | undefined,
    keyId: string | undefined,
    context?: Record<string, string>,
  ): { index: number; plaintext: Buffer } {
    const b = Buffer.from(blob ?? []);
    const index = b[0];
    if (index === undefined || index >= this.arns.length || b.length < 1 + 12 + 16) {
      throw new KmsError('InvalidCiphertextException', 'invalid ciphertext');
    }
    if (keyId !== undefined && keyId !== this.arns[index]) {
      throw new KmsError('IncorrectKeyException', 'the key cannot decrypt the data');
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', must(this.#keys[index]), b.subarray(1, 13));
      decipher.setAAD(contextAad(context));
      decipher.setAuthTag(b.subarray(b.length - 16));
      const plaintext = Buffer.concat([
        decipher.update(b.subarray(13, b.length - 16)),
        decipher.final(),
      ]);
      return { index, plaintext };
    } catch {
      throw new KmsError('InvalidCiphertextException', 'invalid ciphertext');
    }
  }

  #index(keyId: string | undefined): number {
    const index = this.arns.indexOf(keyId ?? '');
    if (index < 0) throw new KmsError('NotFoundException', 'no such key');
    return index;
  }

  send(command: EncryptCommand): Promise<EncryptCommandOutput>;
  send(command: DecryptCommand): Promise<DecryptCommandOutput>;
  send(command: ReEncryptCommand): Promise<ReEncryptCommandOutput>;
  send(
    command: EncryptCommand | DecryptCommand | ReEncryptCommand,
  ): Promise<EncryptCommandOutput | DecryptCommandOutput | ReEncryptCommandOutput> {
    this.sent.push(command);
    return Promise.resolve().then(() => {
      const failure = this.failNext;
      this.failNext = undefined;
      if (failure) throw failure;
      const $metadata = {};
      if (command instanceof EncryptCommand) {
        const { KeyId, Plaintext, EncryptionContext } = command.input;
        const index = this.#index(KeyId);
        return {
          $metadata,
          CiphertextBlob: this.#encrypt(index, must(Plaintext), EncryptionContext),
          KeyId: this.answerKeyId ?? this.arns[index],
        };
      }
      if (command instanceof DecryptCommand) {
        const { KeyId, CiphertextBlob, EncryptionContext } = command.input;
        const { index, plaintext } = this.#decrypt(CiphertextBlob, KeyId, EncryptionContext);
        return {
          $metadata,
          Plaintext: new Uint8Array(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength),
          KeyId: this.answerKeyId ?? this.arns[index],
        };
      }
      const i = command.input;
      const { plaintext } = this.#decrypt(
        i.CiphertextBlob,
        i.SourceKeyId,
        i.SourceEncryptionContext,
      );
      const to = this.#index(i.DestinationKeyId);
      return {
        $metadata,
        CiphertextBlob: this.#encrypt(to, plaintext, i.DestinationEncryptionContext),
        KeyId: this.answerKeyId ?? this.arns[to],
        SourceKeyId: i.SourceKeyId,
      };
    });
  }
}

/** True when every byte of `buffer` is zero. */
export function isZeroed(buffer: Uint8Array): boolean {
  return buffer.length > 0 && buffer.every((b) => b === 0);
}

/** Flips one bit of byte `i` in a copy of `buffer`. */
export function flipped(buffer: Buffer, i: number): Buffer {
  const copy = Buffer.from(buffer);
  copy[i] = must(copy[i]) ^ 0x01;
  return copy;
}

/** `value`, or a failure naming what was missing (instead of a non-null assertion). */
export function must<T>(value: T | null | undefined, what = 'a value'): T {
  if (value === null || value === undefined) throw new Error(`expected ${what}`);
  return value;
}
