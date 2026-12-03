import { describe, expect, it } from 'vitest';
import {
  PSEUDO_LOCALE,
  pseudoLocaliseMessages,
  textDirection,
  translatorFor,
  type MessageTree,
} from '../src/index.js';
import sample from './fixtures/messages/en/sample.json' with { type: 'json' };

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, (c) => `&#${String(c.charCodeAt(0))};`);
}

// A small storefront-like page, built only from translator output. Argument values carry no
// letters, so any ASCII letter left in a text node is untranslated text.
function renderSamplePage(locale: string, messages: MessageTree) {
  const t = translatorFor({ locale, messages: { sample: messages }, namespace: 'sample' });
  const body = [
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
  ].join('');
  return `<html lang="${locale}" dir="${textDirection(locale)}"><body>${body}</body></html>`;
}

function textNodes(html: string) {
  return [...html.matchAll(/>([^<]+)</g)].map((m) => m[1] ?? '');
}

describe('en-XA renders a sample page', () => {
  const en = renderSamplePage('en', sample);
  const pseudo = renderSamplePage(PSEUDO_LOCALE, pseudoLocaliseMessages(sample));

  it('renders in en first (the page itself works)', () => {
    expect(en).toContain("<h1>Today's menu</h1>");
    expect(en).toContain('<p>3 items in your basket</p>');
    expect(en).toContain('<a href="#t">terms</a>');
  });

  it('renders every visible string pseudo-localised, with no English left', () => {
    expect(pseudo).toMatch(/^<html lang="en-XA" dir="ltr">/);
    const nodes = textNodes(pseudo);
    expect(nodes.length).toBeGreaterThanOrEqual(10);
    for (const node of nodes) expect(node, node).not.toMatch(/[A-Za-z]/);
    expect(pseudo).not.toContain('sample.');
  });

  it('keeps arguments, plurals and markup working in en-XA', () => {
    expect(pseudo).toContain('★');
    expect(pseudo).toContain('12.50');
    expect(pseudo).toMatch(/<p>\[3 [^<]+\]<\/p>/);
    expect(pseudo).toMatch(/<a href="#t">[^<A-Za-z]+<\/a>/);
  });

  it('is longer than en, to surface overflow', () => {
    const length = (html: string) => textNodes(html).join('').length;
    expect(length(pseudo)).toBeGreaterThan(length(en) * 1.3);
  });
});
