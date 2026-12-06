// The development key provider (ARCHITECTURE §8, GUARDRAILS §2.6): KEKs held in process memory,
// for local development and tests only. It refuses to start, and refuses every operation, unless
// NODE_ENV is exactly `development` or `test`: production, an unset NODE_ENV and any other value
// are all refused, so a missing setting can never let it run in production. The process
// environment is always checked; an `env` option is checked as well, so it can only narrow where
// the provider runs, never widen it.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { VaultError } from './errors.js';
import { DATA_KEY_BYTES, NONCE_BYTES, TAG_BYTES, zero } from './envelope.js';
import { aadOf, type KeyContext, type KeyProvider, type WrappedKey } from './key-provider.js';

const ALLOWED_ENVIRONMENTS = new Set(['development', 'test']);
/** Dev KEK ids carry a `dev:` prefix, so rows sealed by this provider are recognisable. */
const DEV_KEK_ID = /^dev:[a-z0-9_-]{1,64}$/;
const KEK_BYTES = 32;

export interface DevKeyProviderOptions {
  /** The KEKs by id (`dev:<name>`), each 32 random bytes. They are copied. */
  readonly keks: Readonly<Record<string, Uint8Array>>;
  /** The KEK new data keys are wrapped under; must be one of `keks`. */
  readonly currentKekId: string;
  /**
   * A further environment to judge NODE_ENV from, besides the process environment (which is
   * always checked): both must say development or test.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

type Env = Readonly<Record<string, string | undefined>>;

function assertDevelopment(extra: Env | undefined): void {
  for (const env of extra === undefined ? [process.env] : [process.env, extra]) {
    const mode = env.NODE_ENV;
    if (mode === undefined || !ALLOWED_ENVIRONMENTS.has(mode)) {
      throw new VaultError('dev_provider_refused');
    }
  }
}

export class DevKeyProvider implements KeyProvider {
  readonly currentKekId: string;
  readonly #keks = new Map<string, Buffer>();
  readonly #env: Env | undefined;

  constructor(options: DevKeyProviderOptions) {
    this.#env = options.env;
    assertDevelopment(this.#env);
    for (const [id, key] of Object.entries(options.keks)) {
      if (!DEV_KEK_ID.test(id)) throw new VaultError('invalid_input', 'kek_id');
      if (!(key instanceof Uint8Array) || key.length !== KEK_BYTES) {
        throw new VaultError('invalid_input', 'kek');
      }
      this.#keks.set(id, Buffer.from(key));
    }
    if (!this.#keks.has(options.currentKekId)) {
      throw new VaultError('invalid_input', 'current_kek_id');
    }
    this.currentKekId = options.currentKekId;
  }

  #kek(id: string): Buffer {
    assertDevelopment(this.#env);
    const kek = this.#keks.get(id);
    if (kek === undefined) throw new VaultError('key_provider_failed', 'unknown_kek');
    return kek;
  }

  /** The AAD of a wrapped data key: the KEK id and the secret's own AAD. */
  static #wrapAad(kekId: string, context: KeyContext): Buffer {
    return Buffer.concat([Buffer.from(`dev-wrap|${kekId}|`, 'utf8'), aadOf(context)]);
  }

  #wrapUnder(kekId: string, dataKey: Buffer, context: KeyContext): WrappedKey {
    const kek = this.#kek(kekId);
    if (dataKey.length !== DATA_KEY_BYTES) throw new VaultError('invalid_input', 'data_key');
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(DevKeyProvider.#wrapAad(kekId, context));
    const wrappedKey = Buffer.concat([
      nonce,
      cipher.update(dataKey),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return { wrappedKey, kekId };
  }

  wrap(dataKey: Buffer, context: KeyContext): Promise<WrappedKey> {
    return Promise.resolve().then(() => this.#wrapUnder(this.currentKekId, dataKey, context));
  }

  #unwrap(wrapped: WrappedKey, context: KeyContext): Buffer {
    const kek = this.#kek(wrapped.kekId);
    const blob = wrapped.wrappedKey;
    if (blob.length !== NONCE_BYTES + DATA_KEY_BYTES + TAG_BYTES) {
      throw new VaultError('key_provider_failed', 'wrapped_key');
    }
    const nonce = blob.subarray(0, NONCE_BYTES);
    const body = blob.subarray(NONCE_BYTES, NONCE_BYTES + DATA_KEY_BYTES);
    const tag = blob.subarray(NONCE_BYTES + DATA_KEY_BYTES);
    let first: Buffer | undefined;
    try {
      const decipher = createDecipheriv('aes-256-gcm', kek, nonce, { authTagLength: TAG_BYTES });
      decipher.setAAD(DevKeyProvider.#wrapAad(wrapped.kekId, context));
      decipher.setAuthTag(tag);
      first = decipher.update(body);
      const last = decipher.final();
      const dataKey = Buffer.concat([first, last]);
      zero(last);
      return dataKey;
    } catch {
      throw new VaultError('key_provider_failed', 'unwrap');
    } finally {
      zero(first);
    }
  }

  unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Buffer> {
    return Promise.resolve().then(() => this.#unwrap(wrapped, context));
  }

  rewrap(wrapped: WrappedKey, toKekId: string, context: KeyContext): Promise<WrappedKey> {
    return Promise.resolve().then(() => {
      const dataKey = this.#unwrap(wrapped, context);
      try {
        return this.#wrapUnder(toKekId, dataKey, context);
      } finally {
        zero(dataKey);
      }
    });
  }
}
