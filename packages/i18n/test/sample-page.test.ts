import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  PSEUDO_LOCALE,
  languageSwitcher,
  textDirection,
  translatorFor,
  type Locale,
  type MessageTree,
} from '../src/index.js';
import { pseudoLocaliseMessages } from '../src/pseudo.js';
import sample from './fixtures/messages/en/sample.json' with { type: 'json' };

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, (c) => `&#${String(c.charCodeAt(0))};`);
}

/**
 * A small storefront-like page. The header (the language switcher) renders from the real
 * catalogue through `loadMessages` and `getTranslator`; the body exercises arguments, plurals,
 * markup and nested keys through a fixture catalogue. Argument values carry no ASCII letters,
 * except the language names, which come from Intl (data, not catalogue text) and are listed.
 */
async function renderSamplePage(locale: Locale) {
  const switcher = await languageSwitcher(locale);
  const body: MessageTree = locale === PSEUDO_LOCALE ? pseudoLocaliseMessages(sample) : sample;
  const t = translatorFor({ locale, messages: { sample: body }, namespace: 'sample' });
  const html = [
    `<html lang="${locale}" dir="${textDirection(locale)}"><body>`,
    `<nav><label>${escapeHtml(switcher.label)}</label><p>${escapeHtml(switcher.current)}</p></nav>`,
    `<h1>${escapeHtml(t('title'))}</h1>`,
    `<p>${escapeHtml(t('greeting', { name: '★' }))}</p>`,
    `<p>${escapeHtml(t('basket', { count: 0 }))}</p>`,
    `<p>${escapeHtml(t('basket', { count: 1 }))}</p>`,
    `<p>${escapeHtml(t('basket', { count: 3 }))}</p>`,
    // At run time the chunks arrive as an array of strings, whatever the declared type says.
    `<p>${t.markup('terms', { link: (chunks) => `<a href="#t">${escapeHtml(([] as unknown[]).concat(chunks).join(''))}</a>` })}</p>`,
    `<h2>${escapeHtml(t('item.name'))}</h2>`,
    `<p>${escapeHtml(t('item.price', { price: '12.50' }))}</p>`,
    `<button>${escapeHtml(t('checkout'))}</button>`,
    '</body></html>',
  ].join('');
  const languageNames = switcher.options
    .map((o) => o.name)
    .concat(switcher.currentName)
    // Longest first, so "English (Pseudo-Accents)" is removed before "English".
    .sort((a, b) => b.length - a.length);
  return { html, languageNames };
}

function textNodes(html: string) {
  return [...html.matchAll(/>([^<]+)</g)].map((m) => m[1] ?? '');
}

describe('en-XA renders a sample page', async () => {
  const en = await renderSamplePage(DEFAULT_LOCALE);
  const pseudo = await renderSamplePage(PSEUDO_LOCALE);

  it('renders in en first (the page itself works)', () => {
    expect(en.html).toContain('<label>Language</label>');
    expect(en.html).toContain("<h1>Today's menu</h1>");
    expect(en.html).toContain('<p>3 items in your basket</p>');
    expect(en.html).toContain('<a href="#t">terms</a>');
  });

  it('renders every visible string pseudo-localised, with no English left', () => {
    expect(pseudo.html).toMatch(/^<html lang="en-XA" dir="ltr">/);
    const nodes = textNodes(pseudo.html);
    expect(nodes.length).toBeGreaterThanOrEqual(11);
    for (const node of nodes) {
      const text = pseudo.languageNames.reduce((acc, name) => acc.split(name).join(''), node);
      expect(text, node).not.toMatch(/[A-Za-z]/);
    }
    expect(pseudo.html).not.toContain('sample.');
    expect(pseudo.html).not.toContain('common.');
  });

  it('renders the real catalogue (the switcher) in en-XA, not en', () => {
    expect(pseudo.html).not.toContain('<label>Language</label>');
    expect(pseudo.html).toMatch(/<label>\[[^A-Za-z<]+\]<\/label>/);
  });

  it('keeps arguments, plurals and markup working in en-XA', () => {
    expect(pseudo.html).toContain('★');
    expect(pseudo.html).toContain('12.50');
    expect(pseudo.html).toMatch(/<p>\[3 [^<]+\]<\/p>/);
    expect(pseudo.html).toMatch(/<a href="#t">[^<A-Za-z]+<\/a>/);
  });

  it('is longer than en, to surface overflow', () => {
    const length = (html: string) => textNodes(html).join('').length;
    expect(length(pseudo.html)).toBeGreaterThan(length(en.html) * 1.3);
  });
});
