import { describe, expect, expectTypeOf, it } from 'vitest';
import { negotiateLocale, parseAcceptLanguage, type Locale } from '../src/index.js';

const SUPPORTED = ['en', 'fr', 'pt-BR', 'zh-Hant', 'zh-Hans', 'en-XA'] as const;

function negotiate(input: Parameters<typeof negotiateLocale>[0]) {
  return negotiateLocale(input, SUPPORTED);
}

describe('parseAcceptLanguage', () => {
  it('orders by q-value, keeping header order for ties', () => {
    expect(parseAcceptLanguage('fr-CH, fr;q=0.9, en;q=0.8, de;q=0.7, *;q=0.5')).toEqual([
      'fr-CH',
      'fr',
      'en',
      'de',
      '*',
    ]);
    expect(parseAcceptLanguage('de;q=0.5, en, fr;q=0.5')).toEqual(['en', 'de', 'fr']);
  });

  it('drops q=0 (not acceptable), malformed q-values and invalid tags', () => {
    expect(parseAcceptLanguage('en;q=0, fr;q=0.000, de')).toEqual(['de']);
    expect(parseAcceptLanguage('en;q=2, fr;q=abc, de;q=1.0')).toEqual(['de']);
    expect(parseAcceptLanguage('not a tag, x, es')).toEqual(['es']);
  });

  it('canonicalises case and tolerates whitespace', () => {
    expect(parseAcceptLanguage('  EN-gb ;Q=0.8 ,  pt-br ')).toEqual(['pt-BR', 'en-GB']);
  });

  it('returns nothing for an empty or missing header', () => {
    expect(parseAcceptLanguage('')).toEqual([]);
    expect(parseAcceptLanguage(undefined)).toEqual([]);
  });

  it('reads at most a bounded number of entries from an untrusted header', () => {
    const huge = Array.from({ length: 5000 }, (_, i) => `en;q=0.${String(i % 9)}`).join(',');
    expect(parseAcceptLanguage(huge).length).toBeLessThanOrEqual(32);
  });
});

describe('negotiateLocale', () => {
  it("prefers the user's explicit choice when it is supported", () => {
    expect(negotiate({ userChoice: 'fr', acceptLanguage: 'en', businessDefault: 'en' })).toBe('fr');
  });

  it('ignores an unsupported user choice and falls through to Accept-Language', () => {
    expect(negotiate({ userChoice: 'xx', acceptLanguage: 'fr', businessDefault: 'en' })).toBe('fr');
  });

  it('uses Accept-Language before the business default', () => {
    expect(negotiate({ acceptLanguage: 'fr-CA,en;q=0.5', businessDefault: 'en' })).toBe('fr');
  });

  it('matches by truncation, then by same language and script', () => {
    expect(negotiate({ acceptLanguage: 'fr-CA' })).toBe('fr');
    expect(negotiate({ acceptLanguage: 'pt-PT' })).toBe('pt-BR');
    expect(negotiate({ acceptLanguage: 'zh-TW' })).toBe('zh-Hant');
    expect(negotiate({ acceptLanguage: 'zh-CN' })).toBe('zh-Hans');
    expect(negotiate({ acceptLanguage: 'zh-HK' })).toBe('zh-Hant');
  });

  it('tries each requested language in order before giving up', () => {
    expect(negotiate({ acceptLanguage: 'de, ja;q=0.9, fr;q=0.1', businessDefault: 'en' })).toBe(
      'fr',
    );
  });

  it('serves the pseudo-locale only on an explicit, exact user choice', () => {
    expect(negotiate({ userChoice: 'en-XA' })).toBe('en-XA');
    expect(negotiate({ acceptLanguage: 'en-US' })).toBe('en');
    // A browser header or a business default never selects it (review B, item 3).
    expect(negotiate({ acceptLanguage: 'en-XA' })).toBe('en');
    expect(negotiate({ businessDefault: 'en-XA' })).toBe('en');
    expect(negotiate({ userChoice: 'en-XA-x-test' })).toBe('en');
    // With no plain `en`, the last resort is the first supported locale that is not the pseudo one.
    expect(negotiateLocale({ acceptLanguage: 'en-US' }, ['en-XA', 'fr'])).toBe('fr');
  });

  // Review A, item 5: a region-qualified choice or default is matched like a header entry.
  it('matches a region-qualified user choice and business default', () => {
    expect(negotiate({ userChoice: 'fr-CA', acceptLanguage: 'zh-CN' })).toBe('fr');
    expect(negotiate({ businessDefault: 'pt-PT' })).toBe('pt-BR');
    expect(negotiate({ acceptLanguage: 'de', businessDefault: 'zh-TW' })).toBe('zh-Hant');
    expect(negotiate({ businessDefault: 'es-MX' })).toBe('en');
  });

  // Review A, item 8: Norwegian `no` is the macrolanguage of Bokmål `nb`.
  it('treats no and nb as the same language', () => {
    expect(negotiateLocale({ acceptLanguage: 'no' }, ['en', 'nb'])).toBe('nb');
    expect(negotiateLocale({ acceptLanguage: 'nb-NO' }, ['en', 'no'])).toBe('no');
    expect(negotiateLocale({ acceptLanguage: 'nn' }, ['en', 'nb'])).toBe('en');
  });

  it('falls back to the business default, then to en', () => {
    expect(negotiate({ acceptLanguage: 'de', businessDefault: 'fr' })).toBe('fr');
    expect(negotiate({ acceptLanguage: '*', businessDefault: 'fr' })).toBe('fr');
    expect(negotiate({ acceptLanguage: 'de', businessDefault: 'de' })).toBe('en');
    expect(negotiate({})).toBe('en');
  });

  it('returns the tag as spelled in the supported list', () => {
    expect(negotiate({ userChoice: 'PT-br' })).toBe('pt-BR');
    expect(negotiate({ businessDefault: 'ZH-hant' })).toBe('zh-Hant');
  });

  it('uses the platform locale list by default', () => {
    expect(negotiateLocale({ acceptLanguage: 'en-GB' })).toBe('en');
    expect(negotiateLocale({ acceptLanguage: 'ja' })).toBe('en');
  });

  // Re-check review, S3 item 2: truncation keeps the script.
  it('never truncates to a tag written in another script', () => {
    const pool = ['en', 'zh', 'zh-Hant', 'pa', 'sr'] as const;
    expect(negotiateLocale({ acceptLanguage: 'zh-TW' }, pool)).toBe('zh-Hant');
    expect(negotiateLocale({ acceptLanguage: 'zh-Hant-HK' }, pool)).toBe('zh-Hant');
    expect(negotiateLocale({ acceptLanguage: 'zh-CN' }, pool)).toBe('zh');
    expect(negotiateLocale({ acceptLanguage: 'pa-Arab' }, pool)).toBe('en');
    expect(negotiateLocale({ acceptLanguage: 'pa-IN' }, pool)).toBe('pa');
    expect(negotiateLocale({ acceptLanguage: 'sr-Latn' }, pool)).toBe('en');
    expect(negotiateLocale({ userChoice: 'sr-Latn-RS', businessDefault: 'sr-Latn' }, pool)).toBe(
      'en',
    );
    expect(negotiateLocale({ acceptLanguage: 'sr-RS' }, pool)).toBe('sr');
  });

  // Re-check review, S3 item 4: the result feeds loadMessages without a cast.
  it("returns a Locale for the platform list and the list's own type for a custom one", () => {
    expectTypeOf(negotiateLocale({})).toEqualTypeOf<Locale>();
    expectTypeOf(negotiateLocale({}, ['en', 'fr'] as const)).toEqualTypeOf<'en' | 'fr'>();
  });
});
