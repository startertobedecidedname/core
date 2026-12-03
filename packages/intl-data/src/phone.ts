// Phone numbers (ARCHITECTURE §6): stored as E.164, parsed and validated with libphonenumber-js
// using its full ("max") metadata, so validation checks each country's number patterns and not
// only lengths. The business's country is the default region for numbers typed without "+".
// There is no country allow-list: every country the metadata knows is accepted.
import {
  isSupportedCountry,
  parsePhoneNumberWithError,
  validatePhoneNumberLength,
  ParseError,
  type PhoneNumber,
} from 'libphonenumber-js/max';

import { isCountryCode, type CountryCode } from './countries.js';

declare const e164Brand: unique symbol;

/** A valid phone number in E.164 form: "+" then up to 15 digits, e.g. "+12015550123". */
export type E164 = string & { readonly [e164Brand]: true };

export type PhoneParseError =
  'empty' | 'not_a_number' | 'invalid_country' | 'too_short' | 'too_long' | 'invalid';

export type PhoneParseResult =
  | {
      ok: true;
      e164: E164;
      /** The number's country, or undefined for a non-geographic number (e.g. +800). */
      country: CountryCode | undefined;
    }
  | { ok: false; error: PhoneParseError };

const E164_SHAPE = /^\+[1-9][0-9]{1,14}$/;
const MAX_INPUT_LENGTH = 64;

function lengthError(text: string, region: string | undefined): PhoneParseError {
  const options = region !== undefined && isSupportedCountry(region) ? region : undefined;
  switch (validatePhoneNumberLength(text, options)) {
    case 'TOO_SHORT':
      return 'too_short';
    case 'TOO_LONG':
      return 'too_long';
    case 'INVALID_COUNTRY':
      return 'invalid_country';
    case 'NOT_A_NUMBER':
      return 'not_a_number';
    default:
      return 'invalid';
  }
}

/**
 * Parses a phone number as a person typed it.
 * - With a leading "+" (or "00" style international prefix the region understands), any country.
 * - Without one, it is read as a national number of `defaultCountry` (the business's country).
 * The whole input must be the number: text around it, letters and extensions are refused.
 */
export function parsePhone(input: string, defaultCountry?: CountryCode): PhoneParseResult {
  const text = input.trim();
  if (text === '') return { ok: false, error: 'empty' };
  if (text.length > MAX_INPUT_LENGTH || /[A-Za-z]/.test(text)) {
    return { ok: false, error: 'not_a_number' };
  }
  const region =
    defaultCountry !== undefined && isSupportedCountry(defaultCountry) ? defaultCountry : undefined;

  let parsed: PhoneNumber;
  try {
    parsed = parsePhoneNumberWithError(text, { defaultCountry: region, extract: false });
  } catch (error) {
    if (error instanceof ParseError) {
      switch (error.message) {
        case 'INVALID_COUNTRY':
          return { ok: false, error: 'invalid_country' };
        case 'TOO_SHORT':
          return { ok: false, error: 'too_short' };
        case 'TOO_LONG':
          return { ok: false, error: 'too_long' };
        case 'NOT_A_NUMBER':
          return { ok: false, error: 'not_a_number' };
        default:
          return { ok: false, error: 'invalid' };
      }
    }
    throw error;
  }

  if (parsed.ext !== undefined) return { ok: false, error: 'invalid' };
  if (!parsed.isValid()) return { ok: false, error: lengthError(text, region) };
  const e164 = parsed.number;
  if (!E164_SHAPE.test(e164)) return { ok: false, error: 'invalid' };
  const country =
    parsed.country !== undefined && isCountryCode(parsed.country) ? parsed.country : undefined;
  return { ok: true, e164: e164 as E164, country };
}

/** True when `value` is already a valid number in exact E.164 form (as stored). */
export function isE164(value: unknown): value is E164 {
  if (typeof value !== 'string' || !E164_SHAPE.test(value)) return false;
  const result = parsePhone(value);
  return result.ok && result.e164 === value;
}

export type PhoneFormat = 'international' | 'national' | 'e164' | 'uri';

/**
 * Formats a stored E.164 number for display (`international`, `national`), storage (`e164`) or a
 * tel: link (`uri`). Throws for a value that is not valid E.164.
 */
export function formatPhone(value: E164, style: PhoneFormat = 'international'): string {
  if (!isE164(value)) throw new RangeError('formatPhone: not a valid E.164 number');
  const phone = parsePhoneNumberWithError(value);
  switch (style) {
    case 'international':
      return phone.formatInternational();
    case 'national':
      return phone.formatNational();
    case 'e164':
      return phone.number;
    case 'uri':
      return phone.getURI();
  }
}
