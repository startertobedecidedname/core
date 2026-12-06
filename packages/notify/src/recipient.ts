// Recipients. Addresses are personal data (GUARDRAILS §3), so everything that is kept or logged
// holds a recipient hash instead: HMAC-SHA256 under a secret key over the business, the kind of
// address and the normalised address. A plain hash of an email address can be reversed by guessing
// addresses; an HMAC cannot without the key. The business is part of the input, so the same person
// hashes differently in two businesses and the hashes cannot be joined across tenants.
import { createHmac } from 'node:crypto';
import { inspect } from 'node:util';
import { assertUuid } from '@platform/db';
import { isE164 } from '@platform/intl-data/phone';
import type { AddressKind } from './channels.js';

/** A notification's recipient: an email address, an E.164 phone number, or both. */
export interface Recipient {
  readonly email?: string;
  readonly phone?: string;
}

/** A recipient's address was refused. The message never quotes it. */
export class InvalidRecipientError extends Error {
  override readonly name = 'InvalidRecipientError';
  readonly code: string;
  constructor(code: 'invalid_email' | 'invalid_phone' | 'no_address') {
    super(`recipient refused: ${code}`);
    this.code = code;
  }
}

const REDACTED = '[redacted]';

/** The secret key for recipient hashes. It never prints: not in JSON, not in a log, not inspected. */
export class RecipientHashKey {
  readonly #key: Buffer;

  constructor(key: Uint8Array) {
    if (key.byteLength < 32) {
      throw new RangeError('the recipient hash key must be at least 32 bytes');
    }
    this.#key = Buffer.from(key);
  }

  /** Reads a base64 key (at least 32 bytes once decoded). The error never quotes the text. */
  static fromBase64(text: string): RecipientHashKey {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
      throw new RangeError('the recipient hash key must be base64');
    }
    return new RecipientHashKey(Buffer.from(text, 'base64'));
  }

  /** HMAC-SHA256 (hex) over the business, the address kind and the normalised address. */
  hash(businessId: string, kind: AddressKind, normalisedAddress: string): string {
    const business = assertUuid(businessId, 'businessId');
    return createHmac('sha256', this.#key)
      .update(`${business}\n${kind}\n${normalisedAddress}`, 'utf8')
      .digest('hex');
  }

  toJSON(): string {
    return REDACTED;
  }

  toString(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return `RecipientHashKey ${REDACTED}`;
  }
}

// One "@", nothing that could split a header or an address list (spaces, controls, quotes, angle
// brackets, commas, semicolons, colons, brackets, backslashes), and a dot in the domain. Letters
// of any script are allowed (internationalised addresses).
const EMAIL =
  /^[^\s\p{Cc}"<>()[\]\\,;:@]+@[^\s\p{Cc}"<>()[\]\\,;:@]+\.[^\s\p{Cc}"<>()[\]\\,;:@.]+$/u;

/** The address in the form it is stored, sent to and hashed: NFC, trimmed, lower-case. */
export function normaliseEmail(input: unknown): string {
  if (typeof input !== 'string') throw new InvalidRecipientError('invalid_email');
  const email = input.normalize('NFC').trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email) || email.includes('..')) {
    throw new InvalidRecipientError('invalid_email');
  }
  return email;
}

/** A valid E.164 number (validated with the full metadata, ARCHITECTURE §6), unchanged. */
export function normalisePhone(input: unknown): string {
  if (!isE164(input)) throw new InvalidRecipientError('invalid_phone');
  return input;
}

export function normaliseAddress(kind: AddressKind, input: unknown): string {
  return kind === 'email' ? normaliseEmail(input) : normalisePhone(input);
}
