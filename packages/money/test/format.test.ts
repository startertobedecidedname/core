import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  CURRENCY_CODES,
  InvalidLocaleError,
  MoneyParseError,
  currencyExponent,
  format,
  money,
  parse,
  toDecimalString,
  type CurrencyCode,
  type MoneyParseErrorCode,
} from '../src/index.js';

const NBSP = ' ';
const NNBSP = ' ';

describe('toDecimalString()', () => {
  it.each([
    [123456, 'USD', '1234.56'],
    [5, 'USD', '0.05'],
    [-5, 'USD', '-0.05'],
    [0, 'USD', '0.00'],
    [1234, 'JPY', '1234'],
    [-1234, 'JPY', '-1234'],
    [1, 'KWD', '0.001'],
    [1234567, 'KWD', '1234.567'],
    [Number.MAX_SAFE_INTEGER, 'USD', '90071992547409.91'],
    [-Number.MAX_SAFE_INTEGER, 'KWD', '-9007199254740.991'],
  ] as const)('%i %s is %s', (amount, currency, text) => {
    expect(toDecimalString(money(amount, currency))).toBe(text);
  });
});

describe('format(): Intl, in the viewer locale, at the currency exponent', () => {
  it.each([
    [123456, 'USD', 'en-US', '$1,234.56'],
    [-5, 'USD', 'en-US', '-$0.05'],
    [1234, 'JPY', 'en-US', '¥1,234'],
    [1234, 'JPY', 'ja-JP', '￥1,234'],
    [1234567, 'KWD', 'en-US', `KWD${NBSP}1,234.567`],
    [123456, 'EUR', 'de-DE', `1.234,56${NBSP}€`],
    [123456, 'EUR', 'fr-FR', `1${NNBSP}234,56${NBSP}€`],
    [123456789, 'INR', 'en-IN', '₹12,34,567.89'],
    [Number.MAX_SAFE_INTEGER, 'USD', 'en-US', '$90,071,992,547,409.91'],
  ] as const)('%i %s in %s is %j', (amount, currency, locale, text) => {
    expect(format(money(amount, currency), locale)).toBe(text);
  });

  it('shows every minor digit even where the locale data rounds the currency to fewer', () => {
    // Locale data shows IRR with 0 decimals; ISO 4217 gives it 2. Nothing may be hidden.
    expect(format(money(12345, 'IRR'), 'en-US')).toBe(`IRR${NBSP}123.45`);
    // And it never invents digits: JPY stays whole even in a locale that likes decimals.
    expect(format(money(5, 'JPY'), 'de-DE')).toBe(`5${NBSP}¥`);
  });

  it('supports the currency display option', () => {
    expect(format(money(123456, 'USD'), 'en-US', { currencyDisplay: 'code' })).toBe(
      `USD${NBSP}1,234.56`,
    );
  });

  it('formats every currency in the table without losing a digit (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        fc.constantFrom(...CURRENCY_CODES),
        (amount, currency) => {
          const text = format(money(amount, currency), 'en-US', { currencyDisplay: 'code' });
          const digits = text.replace(/[^0-9]/g, '');
          expect(BigInt(digits)).toBe(BigInt(Math.abs(amount)));
        },
      ),
    );
  });
});

describe('invalid locales (they come from viewers)', () => {
  it.each(['xx-invalid-locale!!', '', 'en_US_'])('%j throws InvalidLocaleError', (locale) => {
    expect(() => parse('5', 'USD', locale)).toThrow(InvalidLocaleError);
    expect(() => format(money(5, 'USD'), locale)).toThrow(InvalidLocaleError);
  });
});

describe('parse(): typed text to minor units', () => {
  it.each([
    ['1,234.56', 'USD', 'en-US', 123456],
    ['1234.5', 'USD', 'en-US', 123450],
    ['0.05', 'USD', 'en-US', 5],
    ['.5', 'USD', 'en-US', 50],
    ['  12  ', 'USD', 'en-US', 1200],
    ['-1.00', 'USD', 'en-US', -100],
    ['−1.00', 'USD', 'en-US', -100],
    ['+3', 'USD', 'en-US', 300],
    ['-0', 'USD', 'en-US', 0],
    ['1,000', 'JPY', 'en-US', 1000],
    ['1000', 'JPY', 'ja-JP', 1000],
    ['1.234', 'KWD', 'en-US', 1234],
    ['0.001', 'KWD', 'en-US', 1],
    ['1.234,56', 'EUR', 'de-DE', 123456],
    ['1234,5', 'EUR', 'de-DE', 123450],
    [`1${NNBSP}234,56`, 'EUR', 'fr-FR', 123456],
    ['1 234,56', 'EUR', 'fr-FR', 123456],
    [`1${NBSP}234,56`, 'EUR', 'fr-FR', 123456],
    ['12,34,567.89', 'INR', 'en-IN', 123456789],
    ['1,234,567.89', 'INR', 'en-IN', 123456789],
    ['1.500', 'KWD', 'ar-KW', 1500],
    ['\uff11\uff12\uff13\uff14', 'JPY', 'ja-JP', 1234], // full-width digits from a CJK input method
    ['\u06f1\u06f2\u06f3\u06f4\u066b\u06f5\u06f6', 'IRR', 'fa-IR', 123456], // Persian digits
    ['\u0967\u0968\u0969', 'INR', 'hi-IN', 12300], // Devanagari digits
    ['\u0661\u0662\u0663', 'EGP', 'en-US', 12300], // Arabic-Indic digits in any locale
    ['1’234.50', 'CHF', 'de-CH', 123450],
    ["1'234.50", 'CHF', 'de-CH', 123450],
    ['١٬٢٣٤٫٥٦', 'EGP', 'ar-EG', 123456],
    ['‏١٢٣٫٤‏', 'EGP', 'ar-EG', 12340],
    ['1234.56', 'EGP', 'ar-EG', 123456],
    ['90071992547409.91', 'USD', 'en-US', Number.MAX_SAFE_INTEGER],
  ] as const)('%j as %s in %s is %i', (text, currency, locale, amount) => {
    expect(parse(text, currency, locale)).toEqual(money(amount, currency));
  });

  it.each([
    // Too many decimals for the currency: refused, never rounded.
    ['1.234', 'USD', 'en-US', 'too_many_decimals'],
    ['1.230', 'USD', 'en-US', 'too_many_decimals'],
    ['1.5', 'JPY', 'en-US', 'too_many_decimals'],
    ['1.0', 'JPY', 'en-US', 'too_many_decimals'],
    ['1.2345', 'KWD', 'en-US', 'too_many_decimals'],
    ['1,234', 'EUR', 'de-DE', 'too_many_decimals'],
    // Empty.
    ['', 'USD', 'en-US', 'empty'],
    ['   ', 'USD', 'en-US', 'empty'],
    // Malformed.
    ['abc', 'USD', 'en-US', 'invalid'],
    ['1.2.3', 'USD', 'en-US', 'invalid'],
    ['$1.00', 'USD', 'en-US', 'invalid'],
    ['1.00 USD', 'USD', 'en-US', 'invalid'],
    ['1e3', 'USD', 'en-US', 'invalid'],
    ['--1', 'USD', 'en-US', 'invalid'],
    ['1-', 'USD', 'en-US', 'invalid'],
    ['-', 'USD', 'en-US', 'invalid'],
    ['.', 'USD', 'en-US', 'invalid'],
    ['1.', 'USD', 'en-US', 'invalid'],
    ['Infinity', 'USD', 'en-US', 'invalid'],
    ['NaN', 'USD', 'en-US', 'invalid'],
    ['0x10', 'USD', 'en-US', 'invalid'],
    // Grouping that does not fit the locale: "1,5" in en-US is a typo for 1.5, never 15.
    ['1,5', 'USD', 'en-US', 'invalid'],
    ['1,23,4', 'USD', 'en-US', 'invalid'],
    [',123', 'USD', 'en-US', 'invalid'],
    ['1,,234', 'USD', 'en-US', 'invalid'],
    ['1234,', 'USD', 'en-US', 'invalid'],
    ['1.234.5', 'EUR', 'de-DE', 'invalid'],
    ['1.00,5', 'USD', 'en-US', 'invalid'],
    // Grouping the locale never writes: Indian grouping in en-US, a dropped digit in de-DE.
    ['12,34,567', 'USD', 'en-US', 'invalid'],
    ['1.00.000', 'EUR', 'de-DE', 'invalid'],
    ['12,34,567,890', 'INR', 'en-IN', 'invalid'],
    // The ASCII comma is not an Arabic group separator: "1,500" could mean 1.5 or 1500 KWD.
    ['1,500', 'KWD', 'ar-KW', 'invalid'],
    // One digit set per amount.
    ['1\u06623', 'EGP', 'ar-EG', 'invalid'],
    ['\uff111', 'JPY', 'ja-JP', 'invalid'],
    // Past the safe-integer range.
    ['90071992547409.92', 'USD', 'en-US', 'overflow'],
    ['99999999999999999999', 'JPY', 'en-US', 'overflow'],
  ] as const)('%j as %s in %s fails with %s', (text, currency, locale, code) => {
    let error: unknown;
    try {
      parse(text, currency, locale);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MoneyParseError);
    expect((error as MoneyParseError).code).toBe(code satisfies MoneyParseErrorCode);
  });

  const LOCALES = ['en-US', 'de-DE', 'fr-FR', 'en-IN', 'de-CH', 'ar-EG', 'ja-JP', 'hi-IN', 'es-ES'];

  it('reads back what the locale writes, for every currency (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        fc.constantFrom(...CURRENCY_CODES),
        fc.constantFrom(...LOCALES),
        (amount, currency: CurrencyCode, locale) => {
          const m = money(amount, currency);
          const digits = currencyExponent(currency);
          const typed = new Intl.NumberFormat(locale, {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
          }).format(toDecimalString(m) as `${number}`);
          expect(parse(typed, currency, locale)).toEqual(m);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
