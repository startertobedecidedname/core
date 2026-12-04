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

  it('does not offer the spelled-out currency name, which can split the digits', () => {
    expect(() =>
      format(money(1234567, 'KWD'), 'en-DE', { currencyDisplay: 'name' } as never),
    ).toThrow(TypeError);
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
  it.each(['xx-invalid-locale!!', '', 'en_US_', null, ['en'], {}] as unknown as string[])(
    '%j throws InvalidLocaleError',
    (locale) => {
      // Warm the caches first: a non-string locale must not slip through a cache hit.
      parse('5', 'USD', 'en');
      format(money(5, 'USD'), 'en');
      expect(() => parse('5', 'USD', locale)).toThrow(InvalidLocaleError);
      expect(() => format(money(5, 'USD'), locale)).toThrow(InvalidLocaleError);
    },
  );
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
    // en-DE writes plain numbers as 1.234,5 but currency amounts as KWD 1,234.500: text that only
    // one convention reads is accepted.
    ['12.50', 'KWD', 'en-DE', 12500],
    ['123.45', 'USD', 'en-DE', 12345],
    ['123,45', 'USD', 'en-DE', 12345],
    ['1,234.567', 'KWD', 'en-DE', 1234567],
    ['1,234', 'USD', 'en-DE', 123400], // what format() shows for USD 1234 in en-DE
    // pt-CV writes the cifrão as the decimal separator of currency amounts.
    ['1234$56', 'USD', 'pt-CV', 123456],
    ['0.001', 'BHD', 'en-SI', 1],
    ['1.000', 'JPY', 'de-AT', 1000], // de-AT groups currency amounts with '.'
    ['1,50-', 'EUR', 'fy', -150], // fy writes the sign last
    // Digits outside the BMP (Chakma): group sizes count characters, not code units.
    [new Intl.NumberFormat('ccp').format(1234), 'JPY', 'ccp', 1234],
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
    ['-1,50-', 'EUR', 'fy', 'invalid'],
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
    // Read differently by the locale's two conventions: 12.5 KWD or 12 500 KWD. Refused.
    ['12.500', 'KWD', 'en-DE', 'invalid'],
    // Too many decimals as the viewer sees amounts is final, never read the other way as
    // thousands (a unit price of 12.995 EUR is not 12 995 EUR).
    ['12.995', 'EUR', 'en-DE', 'too_many_decimals'],
    ['1.234', 'USD', 'en-DE', 'too_many_decimals'],
    ['1.500', 'CHF', 'en-DE', 'too_many_decimals'],
    // A symbol decimal separator needs a digit before it: "$5" in pt-CV is not 0.05.
    ['$5', 'USD', 'pt-CV', 'invalid'],
    ['$1', 'USD', 'kea-CV', 'invalid'],
    ['1,500', 'KWD', 'en-DE', 'invalid'],
    // A leading zero group is never written, so it is never read as grouping.
    ['0,001', 'USD', 'en-US', 'invalid'],
    ['0.500', 'EUR', 'de-DE', 'invalid'],
    // Group sizes in characters: a 6-digit group is never written.
    [
      new Intl.NumberFormat('ccp', { useGrouping: false }).format(1) +
        ',' +
        new Intl.NumberFormat('ccp', { useGrouping: false }).format(234567),
      'JPY',
      'ccp',
      'invalid',
    ],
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

  // Locales whose currency amounts differ from their plain numbers, or that use unusual digits,
  // grouping or separators, plus a spread of others.
  const FORMAT_LOCALES = [
    'en-US', 'en-GB', 'en-IN', 'en-DE', 'en-NL', 'en-IT', 'en-ES', 'en-BE', 'en-SI', 'en-FI',
    'en-CH', 'en-SE', 'en-DK', 'en-PL', 'en-CZ', 'en-HU', 'en-NO', 'en-RO', 'de-DE', 'de-AT',
    'de-CH', 'fr-FR', 'fr-CH', 'fr-CA', 'it-IT', 'es-ES', 'es-MX', 'pt-BR', 'pt-PT', 'pt-CV',
    'kea-CV', 'fy', 'nl-NL', 'sv-SE', 'pl-PL', 'ru-RU', 'uk-UA', 'tr-TR', 'ar', 'ar-EG',
    'ar-KW', 'ar-SA', 'ar-MA', 'fa-IR', 'ur-IN', 'ur-PK', 'he-IL', 'hi-IN', 'bn-BD', 'mr-IN',
    'ne-NP', 'th-TH', 'ja-JP', 'ko-KR', 'zh-CN', 'zh-TW', 'vi-VN', 'id-ID', 'sw-KE', 'am-ET',
    'my-MM', 'ccp', 'ff-Adlm-GN', 'dz-BT',
  ]; // prettier-ignore

  /** True when the locale writes plain numbers and currency amounts with different separators. */
  const mixedCache = new Map<string, boolean>();
  const mixedConventions = (locale: string, currency: CurrencyCode) => {
    const key = `${locale} ${currency}`;
    const cached = mixedCache.get(key);
    if (cached !== undefined) return cached;
    const separators = (nf: Intl.NumberFormat) =>
      nf
        .formatToParts(-1234567.5)
        .filter((p) => p.type === 'decimal' || p.type === 'group')
        .map((p) => p.value)
        .join('');
    const mixed =
      separators(new Intl.NumberFormat(locale)) !==
      separators(new Intl.NumberFormat(locale, { style: 'currency', currency }));
    mixedCache.set(key, mixed);
    return mixed;
  };

  it('keeps the number in one piece in every display option and listed locale (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
        fc.constantFrom<CurrencyCode>('USD', 'JPY', 'KWD', 'BHD', 'EUR', 'INR', 'CHF', 'IRR'),
        fc.constantFrom(...FORMAT_LOCALES),
        fc.constantFrom('symbol', 'narrowSymbol', 'code'),
        (amount, currency, locale, currencyDisplay) => {
          const m = money(amount, currency);
          const exponent = currencyExponent(currency);
          const parts = new Intl.NumberFormat(locale, {
            style: 'currency',
            currency,
            currencyDisplay,
            minimumFractionDigits: exponent,
            maximumFractionDigits: exponent,
          }).formatToParts(toDecimalString(m) as `${number}`);
          expect(parts.map((p) => p.value).join('')).toBe(format(m, locale, { currencyDisplay }));
          const numeric = parts.map((p) =>
            ['integer', 'group', 'decimal', 'fraction'].includes(p.type),
          );
          const first = numeric.indexOf(true);
          const last = numeric.lastIndexOf(true);
          expect(numeric.slice(first, last + 1).every(Boolean)).toBe(true);
        },
      ),
      { numRuns: 1000 },
    );
  }, 60_000);

  it("never misreads format()'s own output, and reads it back wherever it is unambiguous (property)", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }),
          fc.integer({ min: -2_000_000, max: 2_000_000 }),
        ),
        fc.constantFrom<CurrencyCode>('USD', 'JPY', 'KWD', 'BHD', 'EUR', 'INR', 'CHF', 'IRR'),
        fc.constantFrom(...FORMAT_LOCALES),
        (amount, currency, locale) => {
          const m = money(amount, currency);
          const digits = currencyExponent(currency);
          const parts = new Intl.NumberFormat(locale, {
            style: 'currency',
            currency,
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
          }).formatToParts(toDecimalString(m) as `${number}`);
          expect(parts.map((p) => p.value).join('')).toBe(format(m, locale));
          // The sign is typed first even where the locale writes it last (fy: "US$ 0,01-").
          const typed =
            (amount < 0 ? '-' : '') +
            parts
              .filter((p) => ['integer', 'group', 'decimal', 'fraction'].includes(p.type))
              .map((p) => p.value)
              .join('');
          if (!mixedConventions(locale, currency)) {
            expect(parse(typed, currency, locale)).toEqual(m);
            return;
          }
          // Where the two conventions differ, text they read differently is refused; any amount
          // that is read must be the right one.
          try {
            expect(parse(typed, currency, locale)).toEqual(m);
          } catch (error) {
            expect(error).toBeInstanceOf(MoneyParseError);
            expect((error as MoneyParseError).code).toBe('invalid');
          }
        },
      ),
      { numRuns: 2000 },
    );
  }, 60_000);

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
