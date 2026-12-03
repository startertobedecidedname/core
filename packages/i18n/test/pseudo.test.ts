import { isStructurallySame, parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';
import { translatorFor } from '../src/index.js';
import { pseudoLocalise, pseudoLocaliseMessages } from '../src/pseudo.js';

const LETTERS = /[A-Za-z]/;

function format(message: string, values?: Record<string, string | number>, locale = 'en-XA') {
  const t = translatorFor({ locale, messages: { m: { x: message } }, namespace: 'm' });
  return t('x', values);
}

describe('pseudoLocalise', () => {
  it('accents every ASCII letter of the literal text and brackets the message', () => {
    const out = pseudoLocalise('Go to checkout');
    expect(out.startsWith('[')).toBe(true);
    expect(out.endsWith(']')).toBe(true);
    expect(out).not.toMatch(LETTERS);
  });

  it('lengthens text by at least 30%, to catch overflow', () => {
    const en = 'Your order is on its way to the address you gave';
    expect(format(pseudoLocalise(en)).length).toBeGreaterThanOrEqual(Math.ceil(en.length * 1.3));
  });

  it('keeps placeholders, plural keywords, # and tags unchanged', () => {
    const en =
      'Hi {name}, you have {count, plural, =0 {no items} one {# item} other {# items}} in <b>your basket</b>.';
    const out = pseudoLocalise(en);
    // Same arguments, same plural options, same tags: only literal text differs.
    expect(isStructurallySame(parse(en), parse(out)).success).toBe(true);
    expect(out).toContain('{name}');
    expect(out).toMatch(/\{count, ?plural, ?/);
    expect(out).toMatch(/=0 ?\{/);
    expect(out).toMatch(/one ?\{# /);
    expect(out).toContain('<b>');
    expect(out).toContain('</b>');
  });

  it('formats with the original arguments, so pseudo text never breaks a message', () => {
    const out = pseudoLocalise('{count, plural, one {# item} other {# items}}');
    expect(format(out, { count: 1 })).toMatch(/^\[1 [^A-Za-z]+\]$/);
    expect(format(out, { count: 7 })).toMatch(/^\[7 [^A-Za-z]+\]$/);
  });

  it('keeps number, date and select arguments, including skeletons', () => {
    const en =
      'Total {total, number, ::currency/EUR} on {day, date, short}, {kind, select, pickup {collect} other {deliver}}';
    const out = pseudoLocalise(en);
    expect(isStructurallySame(parse(en), parse(out)).success).toBe(true);
    expect(out).toContain('::currency/EUR');
    expect(out).toMatch(/pickup ?\{/);
  });

  it('re-escapes ICU syntax characters in literal text', () => {
    const en = "It''s '{'literal'}' text";
    const out = pseudoLocalise(en);
    const rendered = format(out);
    expect(rendered).toContain("'");
    expect(rendered).toContain('{');
    expect(rendered).toContain('}');
    expect(rendered).not.toMatch(LETTERS);
  });

  it('pseudo-localises nested message objects key by key', () => {
    const out = pseudoLocaliseMessages({ a: 'Open', b: { c: 'Closed {n}' } });
    expect(Object.keys(out)).toEqual(['a', 'b']);
    expect(out.a).toMatch(/^\[[^A-Za-z]+\]$/);
    expect((out.b as Record<string, string>).c).toContain('{n}');
  });

  it('refuses a message that is not valid ICU', () => {
    expect(() => pseudoLocalise('Broken {name')).toThrow();
  });
});
