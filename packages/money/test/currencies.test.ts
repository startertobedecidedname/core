import { describe, expect, it } from 'vitest';

import {
  CURRENCY_CODES,
  CURRENCY_EXPONENTS,
  UnknownCurrencyError,
  currencyExponent,
  isCurrencyCode,
  toCurrencyCode,
} from '../src/index.js';

const ZERO_DECIMAL = [
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW',
  'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]; // prettier-ignore
const THREE_DECIMAL = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];

describe('ISO 4217 currency table', () => {
  it('holds every active currency with a numeric minor unit (155 codes in the 2026-09-17 list)', () => {
    expect(CURRENCY_CODES).toHaveLength(155);
    for (const code of CURRENCY_CODES) {
      expect(code).toMatch(/^[A-Z]{3}$/);
    }
  });

  it('lists the codes sorted and without duplicates', () => {
    expect([...CURRENCY_CODES]).toEqual([...new Set(CURRENCY_CODES)].sort());
  });

  it('has exactly the zero-decimal currencies ISO lists', () => {
    expect(CURRENCY_CODES.filter((c) => CURRENCY_EXPONENTS[c] === 0)).toEqual(ZERO_DECIMAL);
  });

  it('has exactly the three-decimal currencies ISO lists', () => {
    expect(CURRENCY_CODES.filter((c) => CURRENCY_EXPONENTS[c] === 3)).toEqual(THREE_DECIMAL);
  });

  it('gives every other currency two decimals', () => {
    const others = CURRENCY_CODES.filter(
      (c) => !ZERO_DECIMAL.includes(c) && !THREE_DECIMAL.includes(c),
    );
    expect(others.length).toBe(155 - ZERO_DECIMAL.length - THREE_DECIMAL.length);
    for (const code of others) {
      expect(currencyExponent(code), code).toBe(2);
    }
  });

  it('covers the seed businesses (EUR, JPY, KES, USD, KWD, NPR)', () => {
    expect(currencyExponent(toCurrencyCode('EUR'))).toBe(2);
    expect(currencyExponent(toCurrencyCode('JPY'))).toBe(0);
    expect(currencyExponent(toCurrencyCode('KES'))).toBe(2);
    expect(currencyExponent(toCurrencyCode('USD'))).toBe(2);
    expect(currencyExponent(toCurrencyCode('KWD'))).toBe(3);
    expect(currencyExponent(toCurrencyCode('NPR'))).toBe(2);
  });

  it.each([
    'XTS', 'XXX', 'XAU', 'XAG', 'XDR', 'XSU', 'XUA', 'CLF', 'UYW', 'UYI',
    'BOV', 'CHE', 'CHW', 'COU', 'MXV', 'USN', 'XAD', 'HRK', 'SLL',
  ])('does not list %s (fund, metal, testing or withdrawn code)', (code) => {
    expect(isCurrencyCode(code)).toBe(false);
  }); // prettier-ignore

  it.each(['usd', 'Usd', 'US', 'USDD', '', ' USD', 'toString', '__proto__', 'hasOwnProperty'])(
    'refuses %j as a currency code',
    (code) => {
      expect(isCurrencyCode(code)).toBe(false);
      expect(() => toCurrencyCode(code)).toThrow(UnknownCurrencyError);
    },
  );

  it('refuses non-strings', () => {
    for (const value of [undefined, null, 840, {}, ['USD']]) {
      expect(isCurrencyCode(value)).toBe(false);
    }
  });

  it('throws for an unknown code cast past the type system', () => {
    expect(() => currencyExponent('ABC' as never)).toThrow(UnknownCurrencyError);
  });

  it('cannot be mutated at runtime', () => {
    expect(Object.isFrozen(CURRENCY_CODES)).toBe(true);
    expect(Object.isFrozen(CURRENCY_EXPONENTS)).toBe(true);
  });
});
