// The AWS KMS key provider, against a fake KMS client behind the SDK's own command classes. No
// network: the real client is only constructed, to prove it fits the provider's client type.
import { DecryptCommand, EncryptCommand, KMSClient, ReEncryptCommand } from '@aws-sdk/client-kms';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { AwsKmsKeyProvider, type KmsClient } from '../src/aws-kms-key-provider.js';
import { newDataKey } from '../src/envelope.js';
import { VaultError } from '../src/errors.js';
import type { KeyContext } from '../src/key-provider.js';
import { ARN_1, ARN_2, FakeKms, flipped, isZeroed, must } from './helpers.js';

const CONTEXT: KeyContext = {
  businessId: '00000000-0000-4000-8000-000000000001',
  provider: 'stripe',
  purpose: 'api_key',
  version: 2,
};
const EXPECTED_CONTEXT = {
  business_id: CONTEXT.businessId,
  provider: 'stripe',
  purpose: 'api_key',
  version: '2',
};

async function rejection(run: () => Promise<unknown>): Promise<VaultError> {
  const error = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(VaultError);
  return error as VaultError;
}

describe('AwsKmsKeyProvider', () => {
  it('accepts the real SDK client as its client', () => {
    const real = new KMSClient({ region: 'eu-west-1' });
    const client: KmsClient = real;
    expect(new AwsKmsKeyProvider({ client, keyArn: ARN_1 }).currentKekId).toBe(ARN_1);
    real.destroy();
  });

  it('wraps with Encrypt under the key ARN and the encryption context', async () => {
    const kms = new FakeKms();
    const provider = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const dataKey = newDataKey();
    const wrapped = await provider.wrap(dataKey, CONTEXT);
    expect(wrapped.kekId).toBe(ARN_1);
    const [sent] = kms.sent;
    expect(sent).toBeInstanceOf(EncryptCommand);
    expect((sent as EncryptCommand).input).toEqual({
      KeyId: ARN_1,
      Plaintext: dataKey,
      EncryptionContext: EXPECTED_CONTEXT,
    });
    expect((await provider.unwrap(wrapped, CONTEXT)).equals(dataKey)).toBe(true);
    const decrypt = kms.sent[1] as DecryptCommand;
    expect(decrypt).toBeInstanceOf(DecryptCommand);
    expect(decrypt.input).toMatchObject({
      KeyId: ARN_1,
      EncryptionContext: EXPECTED_CONTEXT,
      EncryptionAlgorithm: 'SYMMETRIC_DEFAULT',
    });
  });

  it.each([
    ['business_id', { businessId: '00000000-0000-4000-8000-000000000002' }],
    ['provider', { provider: 'paystack' }],
    ['purpose', { purpose: 'webhook_secret' }],
    ['version', { version: 3 }],
  ] as const)('cannot unwrap under the wrong %s', async (_field, change) => {
    const provider = new AwsKmsKeyProvider({ client: new FakeKms(), keyArn: ARN_1 });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    const error = await rejection(() => provider.unwrap(wrapped, { ...CONTEXT, ...change }));
    expect(error.code).toBe('key_provider_failed');
    expect(error.detail).toBe('InvalidCiphertextException');
  });

  it('detects a flipped bit in the wrapped key, and names the key it expects', async () => {
    const kms = new FakeKms();
    const provider = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    for (let i = 0; i < wrapped.wrappedKey.length; i++) {
      const error = await rejection(() =>
        provider.unwrap({ ...wrapped, wrappedKey: flipped(wrapped.wrappedKey, i) }, CONTEXT),
      );
      expect(error.code).toBe('key_provider_failed');
    }
    // KeyId pins the KEK: a blob from another key is refused, as KMS documents.
    const error = await rejection(() => provider.unwrap({ ...wrapped, kekId: ARN_2 }, CONTEXT));
    expect(error.detail).toBe('IncorrectKeyException');
  });

  it('re-wraps with ReEncrypt, inside KMS, without the data key leaving it', async () => {
    const kms = new FakeKms();
    const one = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const two = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_2 });
    const dataKey = newDataKey();
    const before = await one.wrap(dataKey, CONTEXT);
    kms.sent.length = 0;
    const after = await two.rewrap(before, ARN_2, CONTEXT);
    expect(after.kekId).toBe(ARN_2);
    expect(kms.sent).toHaveLength(1);
    const [sent] = kms.sent;
    expect(sent).toBeInstanceOf(ReEncryptCommand);
    expect((sent as ReEncryptCommand).input).toEqual({
      CiphertextBlob: before.wrappedKey,
      SourceKeyId: ARN_1,
      DestinationKeyId: ARN_2,
      SourceEncryptionContext: EXPECTED_CONTEXT,
      DestinationEncryptionContext: EXPECTED_CONTEXT,
    });
    expect((await two.unwrap(after, CONTEXT)).equals(dataKey)).toBe(true);
  });

  it('refuses an answer that names another key', async () => {
    const kms = new FakeKms();
    const provider = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    kms.answerKeyId = ARN_2;
    expect((await rejection(() => provider.wrap(newDataKey(), CONTEXT))).detail).toBe(
      'encrypt_answer',
    );
    expect((await rejection(() => provider.unwrap(wrapped, CONTEXT))).detail).toBe(
      'decrypt_answer',
    );
    kms.answerKeyId = ARN_1;
    expect((await rejection(() => provider.rewrap(wrapped, ARN_2, CONTEXT))).detail).toBe(
      'reencrypt_answer',
    );
  });

  it('zeroes the plaintext KMS answered with when the answer is refused', async () => {
    const kms = new FakeKms();
    const provider = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    const answers: Uint8Array[] = [];
    const spy: KmsClient = {
      send: ((command: DecryptCommand) =>
        kms.send(command).then((out) => {
          answers.push(must(out.Plaintext));
          return { ...out, KeyId: ARN_2 };
        })) as KmsClient['send'],
    };
    await rejection(() =>
      new AwsKmsKeyProvider({ client: spy, keyArn: ARN_1 }).unwrap(wrapped, CONTEXT),
    );
    expect(answers).toHaveLength(1);
    expect(isZeroed(must(answers[0]))).toBe(true);
  });

  it('hands back a view of the answer, so zeroing it clears the only copy', async () => {
    const kms = new FakeKms();
    const provider = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const wrapped = await provider.wrap(newDataKey(), CONTEXT);
    const answers: Uint8Array[] = [];
    const spy: KmsClient = {
      send: ((command: DecryptCommand) =>
        kms.send(command).then((out) => {
          answers.push(must(out.Plaintext));
          return out;
        })) as KmsClient['send'],
    };
    const key = await new AwsKmsKeyProvider({ client: spy, keyArn: ARN_1 }).unwrap(
      wrapped,
      CONTEXT,
    );
    key.fill(0);
    expect(isZeroed(must(answers[0]))).toBe(true);
  });

  it('reports a KMS failure by its error name only, never its message', async () => {
    const kms = new FakeKms();
    const provider = new AwsKmsKeyProvider({ client: kms, keyArn: ARN_1 });
    const marker = 'fixture-marker-in-kms-message';
    kms.failNext = FakeKms.error('KMSInternalException', `boom ${marker}`);
    const error = await rejection(() => provider.wrap(newDataKey(), CONTEXT));
    expect(error.code).toBe('key_provider_failed');
    expect(error.detail).toBe('KMSInternalException');
    expect(inspect(error, { depth: 10 })).not.toContain(marker);
    expect(error.cause).toBeUndefined();
    kms.failNext = FakeKms.error('not a plain name!', 'x');
    expect((await rejection(() => provider.wrap(newDataKey(), CONTEXT))).detail).toBeUndefined();
  });

  it('takes full key ARNs only (aliases and short ids cannot be compared for rotation)', () => {
    for (const keyArn of [
      'alias/vault',
      '00000000-0000-4000-8000-00000000aaa1',
      'arn:aws:kms:eu-west-1:111122223333:alias/vault',
      `${ARN_1} `,
    ]) {
      expect(() => new AwsKmsKeyProvider({ client: new FakeKms(), keyArn })).toThrow(VaultError);
    }
    expect(
      new AwsKmsKeyProvider({
        client: new FakeKms(),
        keyArn: 'arn:aws-us-gov:kms:us-gov-west-1:111122223333:key/mrk-0123456789abcdef',
      }).currentKekId,
    ).toMatch(/^arn:aws-us-gov:/);
  });
});
