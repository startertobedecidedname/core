// The phone API, built over one libphonenumber-js metadata set. The server builds it over the
// full ("max") metadata in phone.ts; browser and app bundles build it over the small ("min")
// metadata in phone-client.ts (ARCHITECTURE §6).
import type * as Lib from 'libphonenumber-js/max';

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
      /**
       * The number's ISO 3166-1 country, or undefined for a non-geographic number (e.g. +800) or
       * a number of a territory without an ISO country code (+383 XK, +247 AC, +290 8 TA).
       */
      country: CountryCode | undefined;
    }
  | { ok: false; error: PhoneParseError };

export type PhoneFormat = 'international' | 'national' | 'e164' | 'uri';

export interface PhoneApi {
  parsePhone: (input: string, defaultCountry?: CountryCode) => PhoneParseResult;
  isE164: (value: unknown) => value is E164;
  formatPhone: (value: E164, style?: PhoneFormat) => string;
}

/** The parts of a libphonenumber-js entry point (max, min or mobile) that the API uses. */
export type PhoneLibrary = Pick<
  typeof Lib,
  'isSupportedCountry' | 'parsePhoneNumberWithError' | 'validatePhoneNumberLength' | 'ParseError'
>;

const E164_SHAPE = /^\+[1-9][0-9]{1,14}$/;
const MAX_INPUT_LENGTH = 64;

export function createPhoneApi(lib: PhoneLibrary): PhoneApi {
  function lengthError(text: string, region: string | undefined): PhoneParseError {
    const options = region !== undefined && lib.isSupportedCountry(region) ? region : undefined;
    switch (lib.validatePhoneNumberLength(text, options)) {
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
   * The input must be the number: leading text, letters and extensions are refused; trailing
   * punctuation (".", ")") is ignored, as the library does, and never changes the E.164.
   */
  function parsePhone(input: string, defaultCountry?: CountryCode): PhoneParseResult {
    const text = input.trim();
    if (text === '') return { ok: false, error: 'empty' };
    if (text.length > MAX_INPUT_LENGTH || /[A-Za-z]/.test(text)) {
      return { ok: false, error: 'not_a_number' };
    }
    const region =
      defaultCountry !== undefined && lib.isSupportedCountry(defaultCountry)
        ? defaultCountry
        : undefined;

    let parsed: Lib.PhoneNumber;
    try {
      parsed = lib.parsePhoneNumberWithError(text, { defaultCountry: region, extract: false });
    } catch (error) {
      if (error instanceof lib.ParseError) {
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
  function isE164(value: unknown): value is E164 {
    if (typeof value !== 'string' || !E164_SHAPE.test(value)) return false;
    const result = parsePhone(value);
    return result.ok && result.e164 === value;
  }

  /**
   * Formats a stored E.164 number for display (`international`, `national`), storage (`e164`) or
   * a tel: link (`uri`). Throws for a value that is not valid E.164.
   */
  function formatPhone(value: E164, style: PhoneFormat = 'international'): string {
    if (!isE164(value)) throw new RangeError('formatPhone: not a valid E.164 number');
    const phone = lib.parsePhoneNumberWithError(value);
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

  return { parsePhone, isE164, formatPhone };
}
