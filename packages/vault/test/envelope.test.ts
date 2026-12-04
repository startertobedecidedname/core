// The data envelope: AES-256-GCM under a fresh data key, AAD `business_id|provider|purpose|version`.
import { describe, expect, it } from 'vitest';
import {
  DATA_KEY_BYTES,
  MAX_SECRET_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
  newDataKey,
  open,
  seal,
} from '../src/envelope.js';
import { VaultError } from '../src/errors.js';
import { aadOf, encryptionContextOf, type KeyContext } from '../src/key-provider.js';
import { flipped } from './helpers.js';

const CONTEXT: KeyContext = {
  businessId: '00000000-0000-4000-8000-000000000001',
  provider: 'stripe',
  purpose: 'api_key',
  version: 1,
};
const SECRET = Buffer.from('fixture-secret-value-0001', 'utf8');

function failsWith(code: string, run: () => unknown): void {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(VaultError);
  expect((thrown as VaultError).code).toBe(code);
}

describe('the AAD', () => {
  it('is business_id|provider|purpose|version', () => {
    expect(aadOf(CONTEXT).toString('utf8')).toBe(
      '00000000-0000-4000-8000-000000000001|stripe|api_key|1',
    );
    expect(encryptionContextOf(CONTEXT)).toEqual({
      business_id: '00000000-0000-4000-8000-000000000001',
      provider: 'stripe',
      purpose: 'api_key',
      version: '1',
    });
  });

  it('refuses fields that could blur its boundaries or are malformed', () => {
    for (const bad of [
      { ...CONTEXT, provider: 'str|ipe' },
      { ...CONTEXT, purpose: 'api|key' },
      { ...CONTEXT, provider: '' },
      { ...CONTEXT, purpose: 'API_KEY' },
      { ...CONTEXT, businessId: 'not-a-uuid' },
      { ...CONTEXT, businessId: '0000000A-0000-4000-8000-00000000000B' },
      { ...CONTEXT, version: 0 },
      { ...CONTEXT, version: 1.5 },
    ]) {
      failsWith('invalid_input', () => aadOf(bad));
    }
  });
});

describe('seal and open', () => {
  it('round-trips a secret', () => {
    const key = newDataKey();
    const sealed = seal(SECRET, aadOf(CONTEXT), key);
    expect(sealed.nonce).toHaveLength(NONCE_BYTES);
    expect(sealed.ciphertext).toHaveLength(SECRET.length + TAG_BYTES);
    expect(sealed.ciphertext.includes(SECRET)).toBe(false);
    expect(open(sealed, aadOf(CONTEXT), key).equals(SECRET)).toBe(true);
  });

  // ROADMAP P0-13: ciphertext under the wrong AAD fails to decrypt. Every field, one at a time.
  it.each([
    ['business_id', { businessId: '00000000-0000-4000-8000-000000000002' }],
    ['provider', { provider: 'paystack' }],
    ['purpose', { purpose: 'webhook_secret' }],
    ['version', { version: 2 }],
  ] as const)('fails under the wrong %s', (_field, change) => {
    const key = newDataKey();
    const sealed = seal(SECRET, aadOf(CONTEXT), key);
    expect(open(sealed, aadOf(CONTEXT), key).equals(SECRET)).toBe(true); // the control
    failsWith('decrypt_failed', () => open(sealed, aadOf({ ...CONTEXT, ...change }), key));
  });

  it('detects a flipped bit in every byte of the ciphertext, the tag and the nonce', () => {
    const key = newDataKey();
    const aad = aadOf(CONTEXT);
    const sealed = seal(SECRET, aad, key);
    for (let i = 0; i < sealed.ciphertext.length; i++) {
      failsWith('decrypt_failed', () =>
        open({ ciphertext: flipped(sealed.ciphertext, i), nonce: sealed.nonce }, aad, key),
      );
    }
    for (let i = 0; i < sealed.nonce.length; i++) {
      failsWith('decrypt_failed', () =>
        open({ ciphertext: sealed.ciphertext, nonce: flipped(sealed.nonce, i) }, aad, key),
      );
    }
    expect(open(sealed, aad, key).equals(SECRET)).toBe(true);
  });

  it('fails with another data key, a truncated tag or a short nonce', () => {
    const key = newDataKey();
    const aad = aadOf(CONTEXT);
    const sealed = seal(SECRET, aad, key);
    failsWith('decrypt_failed', () => open(sealed, aad, newDataKey()));
    failsWith('decrypt_failed', () =>
      open({ ciphertext: sealed.ciphertext.subarray(0, -1), nonce: sealed.nonce }, aad, key),
    );
    failsWith('decrypt_failed', () =>
      open({ ciphertext: sealed.ciphertext, nonce: sealed.nonce.subarray(0, 11) }, aad, key),
    );
    failsWith('decrypt_failed', () =>
      open({ ciphertext: sealed.ciphertext.subarray(0, TAG_BYTES), nonce: sealed.nonce }, aad, key),
    );
  });

  it('uses a fresh random nonce every time, so the same secret never gives the same bytes', () => {
    const key = newDataKey();
    const aad = aadOf(CONTEXT);
    const nonces = new Set<string>();
    const ciphertexts = new Set<string>();
    const n = 20_000;
    for (let i = 0; i < n; i++) {
      const sealed = seal(SECRET, aad, key);
      nonces.add(sealed.nonce.toString('hex'));
      ciphertexts.add(sealed.ciphertext.toString('hex'));
    }
    expect(nonces.size).toBe(n);
    expect(ciphertexts.size).toBe(n);
  });

  it('makes fresh 256-bit data keys', () => {
    const keys = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const key = newDataKey();
      expect(key).toHaveLength(DATA_KEY_BYTES);
      keys.add(key.toString('hex'));
    }
    expect(keys.size).toBe(1000);
  });

  it('refuses an empty secret, one over the limit, and a data key of the wrong size', () => {
    const aad = aadOf(CONTEXT);
    failsWith('invalid_input', () => seal(Buffer.alloc(0), aad, newDataKey()));
    failsWith('invalid_input', () =>
      seal(Buffer.alloc(MAX_SECRET_BYTES + 1, 1), aad, newDataKey()),
    );
    expect(seal(Buffer.alloc(MAX_SECRET_BYTES, 1), aad, newDataKey()).ciphertext).toHaveLength(
      MAX_SECRET_BYTES + TAG_BYTES,
    );
    failsWith('invalid_input', () => seal(SECRET, aad, Buffer.alloc(16)));
  });
});
