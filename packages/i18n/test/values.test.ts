import { describe, expect, it } from 'vitest';
import { getTranslator, translatorFor } from '../src/index.js';

// Re-check review blocker: with no values object, use-intl takes a fast path that returns the raw
// ICU text ("Language: {language}") and never calls onError. An unclosed argument renders as-is,
// and an undefined value renders as an empty string. Every one of these must throw instead.

const messages = {
  greeting: 'Hello {name}',
  broken: 'Hi {name',
  plain: 'Hello',
  count: '{n, plural, one {# item} other {# items}}',
};

describe('translator values', () => {
  const t = translatorFor({ locale: 'en', messages });

  it('throws when a message with arguments is called with no values', () => {
    expect(() => t('greeting')).toThrow();
    expect(() => t('count')).toThrow();
  });

  it('throws on a malformed message even with no values', () => {
    expect(() => t('broken')).toThrow();
  });

  it('throws on an undefined or null value instead of rendering an empty string', () => {
    expect(() => t('greeting', { name: undefined as unknown as string })).toThrow(/name/);
    expect(() => t('greeting', { name: null as unknown as string })).toThrow(/name/);
  });

  it('still renders a message without arguments, and one with its values', () => {
    expect(t('plain')).toBe('Hello');
    expect(t('greeting', { name: 'Ana' })).toBe('Hello Ana');
    expect(t('count', { n: 2 })).toBe('2 items');
  });

  it('applies the same rules to the platform translator', async () => {
    const real = await getTranslator('en', 'common');
    const loose = real as unknown as (key: string, values?: Record<string, unknown>) => string;
    expect(() => loose('languageSwitcher.current')).toThrow();
    expect(() => loose('languageSwitcher.current', { language: undefined })).toThrow(/language/);
    expect(real('languageSwitcher.current', { language: 'English' })).toBe('Language: English');
    expect(real('languageSwitcher.label')).toBe('Language');
  });

  it('applies the rules to markup and rich text too', () => {
    const m = translatorFor({ locale: 'en', messages: { link: 'Go <a>{place}</a>' } });
    const markup = m.markup as unknown as (key: string, values?: Record<string, unknown>) => string;
    expect(() => markup('link', { a: (c: string) => c })).toThrow();
    expect(() => markup('link', { a: (c: string) => c, place: undefined })).toThrow(/place/);
    expect(markup('link', { a: (c: string) => `[${c}]`, place: 'home' })).toBe('Go [home]');
  });
});
