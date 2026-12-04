// The AWS KMS key provider (ARCHITECTURE §8). The KEK is a symmetric KMS key; data keys are wrapped
// with Encrypt, unwrapped with Decrypt and re-wrapped with ReEncrypt, which changes the KEK without
// the data key leaving KMS. The client is injected (tests use a fake; no network in tests).
//
// Provider behaviour relied on, from AWS's own API reference:
// - Encrypt takes up to 4096 bytes of plaintext and answers with the key ARN it used (KeyId).
//   https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html
// - Decrypt with KeyId uses only that key (IncorrectKeyException otherwise); the encryption context
//   must match exactly (InvalidCiphertextException otherwise); the answer's KeyId is the key ARN.
//   https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html
// - ReEncrypt decrypts and re-encrypts entirely within KMS (SourceKeyId, DestinationKeyId, source
//   and destination encryption contexts); the answer's KeyId is the destination key ARN.
//   https://docs.aws.amazon.com/kms/latest/APIReference/API_ReEncrypt.html
// - The encryption context is not secret and may appear in CloudTrail logs, so it holds ids and
//   codes only. https://docs.aws.amazon.com/kms/latest/developerguide/encrypt_context.html
import {
  DecryptCommand,
  EncryptCommand,
  ReEncryptCommand,
  type DecryptCommandOutput,
  type EncryptCommandOutput,
  type ReEncryptCommandOutput,
} from '@aws-sdk/client-kms';
import { VaultError } from './errors.js';
import { DATA_KEY_BYTES } from './envelope.js';
import {
  encryptionContextOf,
  type KeyContext,
  type KeyProvider,
  type WrappedKey,
} from './key-provider.js';

/** The part of the SDK's KMSClient the provider uses. A real `KMSClient` satisfies it. */
export interface KmsClient {
  send(command: EncryptCommand): Promise<EncryptCommandOutput>;
  send(command: DecryptCommand): Promise<DecryptCommandOutput>;
  send(command: ReEncryptCommand): Promise<ReEncryptCommandOutput>;
}

/**
 * A full key ARN. Aliases and short key ids are refused: the vault compares the stored KEK id with
 * the current one to find what rotation must re-wrap, and KMS answers with the key ARN.
 */
const KEY_ARN = /^arn:aws[a-z-]*:kms:[a-z0-9-]{1,32}:[0-9]{12}:key\/[A-Za-z0-9-]{1,128}$/;

export interface AwsKmsKeyProviderOptions {
  readonly client: KmsClient;
  /** The ARN of the symmetric KMS key that wraps new data keys. */
  readonly keyArn: string;
}

/** The KMS error's name (`IncorrectKeyException`) if it is a plain identifier; never its message. */
function errorName(error: unknown): string | undefined {
  const name = (error as { name?: unknown } | null)?.name;
  return typeof name === 'string' && /^[A-Za-z]{1,64}$/.test(name) ? name : undefined;
}

/** Runs one KMS call; any failure becomes `key_provider_failed` with the error's name only. */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new VaultError('key_provider_failed', errorName(error));
  }
}

function checkArn(arn: string, what: string): string {
  if (typeof arn !== 'string' || !KEY_ARN.test(arn)) throw new VaultError('invalid_input', what);
  return arn;
}

export class AwsKmsKeyProvider implements KeyProvider {
  readonly currentKekId: string;
  readonly #client: KmsClient;

  constructor(options: AwsKmsKeyProviderOptions) {
    this.#client = options.client;
    this.currentKekId = checkArn(options.keyArn, 'key_arn');
  }

  async wrap(dataKey: Buffer, context: KeyContext): Promise<WrappedKey> {
    if (dataKey.length !== DATA_KEY_BYTES) throw new VaultError('invalid_input', 'data_key');
    const EncryptionContext = encryptionContextOf(context);
    const out = await call(() =>
      this.#client.send(
        new EncryptCommand({ KeyId: this.currentKekId, Plaintext: dataKey, EncryptionContext }),
      ),
    );
    if (out.KeyId !== this.currentKekId || !out.CiphertextBlob?.length) {
      throw new VaultError('key_provider_failed', 'encrypt_answer');
    }
    return { wrappedKey: Buffer.from(out.CiphertextBlob), kekId: out.KeyId };
  }

  async unwrap(wrapped: WrappedKey, context: KeyContext): Promise<Buffer> {
    const kekId = checkArn(wrapped.kekId, 'kek_id');
    const EncryptionContext = encryptionContextOf(context);
    const out = await call(() =>
      this.#client.send(
        new DecryptCommand({
          KeyId: kekId,
          CiphertextBlob: wrapped.wrappedKey,
          EncryptionContext,
          EncryptionAlgorithm: 'SYMMETRIC_DEFAULT',
        }),
      ),
    );
    const plaintext = out.Plaintext;
    if (out.KeyId !== kekId || plaintext?.length !== DATA_KEY_BYTES) {
      plaintext?.fill(0);
      throw new VaultError('key_provider_failed', 'decrypt_answer');
    }
    // A view over the SDK's own bytes, so zeroing it after use zeroes the only copy we hold.
    return Buffer.from(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
  }

  async rewrap(wrapped: WrappedKey, toKekId: string, context: KeyContext): Promise<WrappedKey> {
    const from = checkArn(wrapped.kekId, 'kek_id');
    const to = checkArn(toKekId, 'to_kek_id');
    const encryptionContext = encryptionContextOf(context);
    const out = await call(() =>
      this.#client.send(
        new ReEncryptCommand({
          CiphertextBlob: wrapped.wrappedKey,
          SourceKeyId: from,
          DestinationKeyId: to,
          SourceEncryptionContext: encryptionContext,
          DestinationEncryptionContext: encryptionContext,
        }),
      ),
    );
    if (out.KeyId !== to || !out.CiphertextBlob?.length) {
      throw new VaultError('key_provider_failed', 'reencrypt_answer');
    }
    return { wrappedKey: Buffer.from(out.CiphertextBlob), kekId: out.KeyId };
  }
}
