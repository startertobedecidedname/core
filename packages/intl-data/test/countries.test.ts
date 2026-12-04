import { isCurrencyCode } from '@platform/money';
import { describe, expect, it } from 'vitest';

import {
  COUNTRY_CODES,
  UnknownCountryError,
  countryDefaults,
  isCountryCode,
  toCountryCode,
} from '../src/index.js';

describe('countries', () => {
  it('lists the 249 ISO 3166-1 alpha-2 codes, sorted and unique', () => {
    expect(COUNTRY_CODES).toHaveLength(249);
    expect([...COUNTRY_CODES]).toEqual([...new Set(COUNTRY_CODES)].sort());
    for (const code of COUNTRY_CODES) expect(code).toMatch(/^[A-Z]{2}$/);
  });

  it.each([
    'XK',
    'EU',
    'UN',
    'ZZ',
    'AC',
    'TA',
    'UK',
    'us',
    'Us',
    'USA',
    '',
    'toString',
    '__proto__',
  ])('refuses %j', (code) => {
    expect(isCountryCode(code)).toBe(false);
    expect(() => toCountryCode(code)).toThrow(UnknownCountryError);
  });

  it('refuses non-strings', () => {
    for (const value of [undefined, null, 840, {}]) expect(isCountryCode(value)).toBe(false);
  });

  it('gives every country a currency from the money table, except Antarctica', () => {
    for (const code of COUNTRY_CODES) {
      const { currency } = countryDefaults(code);
      if (code === 'AQ') {
        expect(currency).toBeNull();
      } else {
        expect(isCurrencyCode(currency), code).toBe(true);
      }
    }
  });

  it('gives every country a locale that Intl accepts, ending in its own region', () => {
    for (const code of COUNTRY_CODES) {
      const { locale } = countryDefaults(code);
      expect(Intl.getCanonicalLocales(locale), code).toEqual([locale]);
      expect(new Intl.Locale(locale).region, code).toBe(code);
    }
  });

  it('gives every country an ISO first day of the week', () => {
    for (const code of COUNTRY_CODES) {
      expect([1, 5, 6, 7]).toContain(countryDefaults(code).firstDayOfWeek);
    }
  });

  // The seed businesses (ROADMAP) and a few well-known cases.
  it.each([
    ['PT', 'EUR', 'pt-PT', 7, 'inclusive'],
    ['JP', 'JPY', 'ja-JP', 7, 'inclusive'],
    ['KE', 'KES', 'sw-KE', 7, 'inclusive'],
    ['US', 'USD', 'en-US', 7, 'exclusive'],
    ['CA', 'CAD', 'en-CA', 7, 'exclusive'],
    ['KW', 'KWD', 'ar-KW', 6, 'inclusive'],
    ['NP', 'NPR', 'ne-NP', 7, 'inclusive'],
    ['GB', 'GBP', 'en-GB', 1, 'inclusive'],
    ['DE', 'EUR', 'de-DE', 1, 'inclusive'],
    ['AF', 'AFN', 'fa-AF', 6, 'inclusive'],
    ['MV', 'MVR', 'dv-MV', 5, 'inclusive'],
  ] as const)('%s defaults to %s, %s, first day %i, %s tax', (code, currency, locale, day, tax) => {
    expect(countryDefaults(code)).toEqual({
      code,
      currency,
      locale,
      firstDayOfWeek: day,
      taxMode: tax,
    });
  });

  it('throws for an unknown code cast past the type system', () => {
    expect(() => countryDefaults('XK' as never)).toThrow(UnknownCountryError);
  });

  it('names a rejected value in the error only when it looks like a code, never free text', () => {
    const errorFor = (value: string): UnknownCountryError => {
      try {
        toCountryCode(value);
      } catch (e) {
        if (e instanceof UnknownCountryError) return e;
      }
      throw new Error('expected UnknownCountryError');
    };
    expect(errorFor('XK').country).toBe('XK');
    expect(errorFor('XK').message).toContain('XK');
    const freeText = errorFor('Flat 3, Secret Lane 9');
    expect(freeText.country).toBeUndefined();
    expect(freeText.message).not.toContain('Secret');
  });
});
