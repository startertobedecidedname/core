// Recipients are personal data: they are normalised, hashed with a keyed HMAC per business, and
// neither the key nor an address ever prints (GUARDRAILS §3, ARCHITECTURE §10).
import { createHash, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  InvalidRecipientError,
  normaliseAddress,
  normaliseEmail,
  normalisePhone,
  RecipientHashKey,
} from '../src/recipient.js';
import { Secret } from '../src/secret.js';
import { EMAIL, PHONE } from './helpers.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

describe('normaliseEmail()', () => {
  it('trims, lower-cases and NFC-normalises', () => {
    expect(normaliseEmail('  Ada.Example@EXAMPLE.com ')).toBe(EMAIL);
    expect(normaliseEmail('José@example.com')).toBe('josé@example.com');
  });

  it.each([
    ['', 'empty'],
    ['no-at.example.com', 'no @'],
    ['a@b@example.com', 'two @'],
    ['a@example', 'no dot in the domain'],
    ['a b@example.com', 'a space'],
    ['a@example.com\r\nBcc: x@example.com', 'a header break'],
    ['a,b@example.com', 'a list separator'],
    ['"a"@example.com', 'a quote'],
    ['<a@example.com>', 'angle brackets'],
    ['a..b@example.com', 'two dots'],
    [`${'a'.repeat(250)}@example.com`, 'over 254 characters'],
  ])('refuses %j (%s) without quoting it', (input) => {
    let error: unknown;
    try {
      normaliseEmail(input);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(InvalidRecipientError);
    expect((error as InvalidRecipientError).code).toBe('invalid_email');
    if (input !== '') expect((error as Error).message).not.toContain(input);
  });

  it('refuses a value that is not a string', () => {
    expect(() => normaliseEmail(42)).toThrow(InvalidRecipientError);
  });
});

describe('normalisePhone()', () => {
  it('takes a valid E.164 number unchanged and refuses anything else', () => {
    expect(normalisePhone(PHONE)).toBe(PHONE);
    for (const bad of ['02079460018', '+4402079460018', '+0123456789', '', 7, undefined]) {
      expect(() => normalisePhone(bad)).toThrow(InvalidRecipientError);
    }
  });

  it('is chosen by the address kind', () => {
    expect(normaliseAddress('phone', PHONE)).toBe(PHONE);
    expect(normaliseAddress('email', 'ADA.EXAMPLE@example.com')).toBe(EMAIL);
  });
});

describe('RecipientHashKey', () => {
  it('is an HMAC: not a plain hash of the address, and different under another key', () => {
    const key = new RecipientHashKey(randomBytes(32));
    const hash = key.hash(A, 'email', EMAIL);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(createHash('sha256').update(EMAIL).digest('hex'));
    expect(new RecipientHashKey(randomBytes(32)).hash(A, 'email', EMAIL)).not.toBe(hash);
    expect(key.hash(A, 'email', EMAIL)).toBe(hash);
  });

  it('hashes the same address differently in two businesses and for two kinds', () => {
    const key = new RecipientHashKey(randomBytes(32));
    expect(key.hash(A, 'email', EMAIL)).not.toBe(key.hash(B, 'email', EMAIL));
    expect(key.hash(A, 'phone', PHONE)).not.toBe(key.hash(A, 'email', PHONE));
  });

  it('refuses a key under 32 bytes, bad base64 and a malformed business id', () => {
    expect(() => new RecipientHashKey(randomBytes(31))).toThrow(RangeError);
    expect(() => RecipientHashKey.fromBase64('not base64!')).toThrow(RangeError);
    expect(() => RecipientHashKey.fromBase64(randomBytes(16).toString('base64'))).toThrow(
      RangeError,
    );
    const key = RecipientHashKey.fromBase64(randomBytes(32).toString('base64'));
    expect(() => key.hash('not-a-uuid', 'email', EMAIL)).toThrow();
  });

  it('never prints the key', () => {
    const raw = randomBytes(32);
    const key = new RecipientHashKey(raw);
    for (const shown of [JSON.stringify({ key }), String(key), inspect(key)]) {
      expect(shown).not.toContain(raw.toString('hex'));
      expect(shown).not.toContain(raw.toString('base64'));
      expect(shown).toContain('[redacted]');
    }
  });
});

describe('Secret', () => {
  it('never prints its value, and reveals it only when asked', () => {
    const value = `re_${randomBytes(16).toString('hex')}`;
    const secret = new Secret(value);
    for (const shown of [JSON.stringify({ secret }), String(secret), inspect({ secret })]) {
      expect(shown).not.toContain(value);
    }
    expect(secret.reveal()).toBe(value);
    expect(() => new Secret('')).toThrow(RangeError);
  });
});
