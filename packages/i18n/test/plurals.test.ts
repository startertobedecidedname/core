import { describe, expect, it } from 'vitest';
import { translatorFor } from '../src/index.js';

// Every CLDR plural category, so each locale picks its own category per count.
const ALL_CATEGORIES =
  '{count, plural, zero {zero} one {one} two {two} few {few} many {many} other {other}}';

function category(locale: string, count: number) {
  const t = translatorFor({ locale, messages: { m: { x: ALL_CATEGORIES } }, namespace: 'm' });
  return t('x', { count });
}

describe('ICU plurals through the translator', () => {
  it('en: one and other, with # formatted', () => {
    const t = translatorFor({
      locale: 'en',
      messages: { m: { items: '{count, plural, =0 {No items} one {# item} other {# items}}' } },
      namespace: 'm',
    });
    expect(t('items', { count: 0 })).toBe('No items');
    expect(t('items', { count: 1 })).toBe('1 item');
    expect(t('items', { count: 2 })).toBe('2 items');
    expect(t('items', { count: 1000 })).toBe('1,000 items');
  });

  it('ar: zero, one, two, few, many and other', () => {
    expect([0, 1, 2, 3, 11, 100].map((n) => category('ar', n))).toEqual([
      'zero',
      'one',
      'two',
      'few',
      'many',
      'other',
    ]);
  });

  it('ru: one, few and many', () => {
    expect([1, 2, 5, 21, 22, 25, 11].map((n) => category('ru', n))).toEqual([
      'one',
      'few',
      'many',
      'one',
      'few',
      'many',
      'many',
    ]);
  });

  it('pl: one, few and many', () => {
    expect([1, 2, 5, 12, 22, 25].map((n) => category('pl', n))).toEqual([
      'one',
      'few',
      'many',
      'many',
      'few',
      'many',
    ]);
  });

  it('ja: other only', () => {
    expect([0, 1, 2, 5].map((n) => category('ja', n))).toEqual([
      'other',
      'other',
      'other',
      'other',
    ]);
  });

  it('en ordinals through selectordinal', () => {
    const t = translatorFor({
      locale: 'en',
      messages: {
        m: { place: '{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}' },
      },
      namespace: 'm',
    });
    expect([1, 2, 3, 4, 11, 21].map((n) => t('place', { n }))).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '21st',
    ]);
  });
});
