import { DEFAULT_LOCALE, LOCALES, PSEUDO_LOCALE } from './locales.js';

// Accept-Language is untrusted input: read a bounded part of it.
const MAX_HEADER_LENGTH = 1024;
const MAX_ENTRIES = 32;
const QVALUE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

/** Canonical BCP 47 spelling of a tag, or undefined if it is not a valid tag. */
function canonical(tag: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

/**
 * Parses an `Accept-Language` header (RFC 9110 §12.5.4) into canonical tags, most preferred
 * first. Entries with q=0, a malformed q-value or an invalid tag are dropped. Ties keep header
 * order. `*` is kept as `*`.
 */
export function parseAcceptLanguage(header: string | undefined): string[] {
  if (!header) return [];
  const entries: { tag: string; q: number; index: number }[] = [];
  for (const part of header.slice(0, MAX_HEADER_LENGTH).split(',').slice(0, MAX_ENTRIES)) {
    const [rawTag = '', ...params] = part.split(';').map((s) => s.trim());
    let q = 1000;
    let valid = true;
    for (const param of params) {
      const [name = '', value = ''] = param.split('=').map((s) => s.trim());
      if (name.toLowerCase() !== 'q') continue;
      if (!QVALUE.test(value)) valid = false;
      // A q-value is at most three decimals, compared exactly as thousandths.
      else q = Math.round(Number(value) * 1000);
    }
    if (!valid || q === 0 || rawTag === '') continue;
    const tag = rawTag === '*' ? '*' : canonical(rawTag);
    if (tag === undefined) continue;
    entries.push({ tag, q, index: entries.length });
  }
  return entries.sort((a, b) => b.q - a.q || a.index - b.index).map((e) => e.tag);
}

interface Candidate {
  tag: string;
  canonical: string;
  language: string;
  script: string | undefined;
}

function candidates(supported: readonly string[]): Candidate[] {
  return supported.flatMap((tag) => {
    const c = canonical(tag);
    if (c === undefined) return [];
    const max = new Intl.Locale(c).maximize();
    return [{ tag, canonical: c, language: max.language, script: max.script }];
  });
}

/**
 * Finds the supported locale for one requested tag: an exact match, then a match on a truncated
 * tag (RFC 4647 lookup: `zh-Hant-TW` → `zh-Hant` → `zh`), then a supported locale with the same
 * language and script (`pt-PT` → `pt-BR`, `zh-TW` → `zh-Hant`, never `zh-Hans`). The
 * pseudo-locale matches only exactly.
 */
function match(requested: string, pool: Candidate[]): string | undefined {
  const req = canonical(requested);
  if (req === undefined) return undefined;
  const lower = (s: string) => s.toLowerCase();
  const subtags = req.split('-');
  for (let n = subtags.length; n > 0; n--) {
    const prefix = lower(subtags.slice(0, n).join('-'));
    // Truncation never lands on the pseudo-locale: `en-XA-x` is not a request for `en-XA`.
    const hit = pool.find(
      (c) =>
        lower(c.canonical) === prefix && (n === subtags.length || c.canonical !== PSEUDO_LOCALE),
    );
    if (hit) return hit.tag;
  }
  const max = new Intl.Locale(req).maximize();
  const same = pool
    .filter((c) => c.canonical !== PSEUDO_LOCALE)
    .filter((c) => c.language === max.language && c.script === max.script)
    // The shortest tag is the most general one (`pt` before `pt-BR`).
    .sort((a, b) => a.canonical.length - b.canonical.length)[0];
  return same?.tag;
}

export interface NegotiationInput {
  /** The locale the user picked explicitly (switcher, saved preference). */
  userChoice?: string | undefined;
  /** The raw `Accept-Language` header. */
  acceptLanguage?: string | undefined;
  /** The business's default locale. */
  businessDefault?: string | undefined;
}

/**
 * Chooses the locale for a customer (ARCHITECTURE §6): the user's explicit choice if supported,
 * else the best `Accept-Language` match, else the business default, else `en` (or, for a list
 * without `en`, its first locale that is not the pseudo-locale). Returns a tag spelled as in
 * `supported`.
 */
export function negotiateLocale(
  input: NegotiationInput,
  supported: readonly string[] = LOCALES,
): string {
  const pool = candidates(supported);
  const exact = (tag: string | undefined) => {
    const c = tag === undefined ? undefined : canonical(tag);
    return c === undefined
      ? undefined
      : pool.find((p) => p.canonical.toLowerCase() === c.toLowerCase())?.tag;
  };

  const chosen = exact(input.userChoice);
  if (chosen) return chosen;

  for (const tag of parseAcceptLanguage(input.acceptLanguage)) {
    if (tag === '*') break;
    const hit = match(tag, pool);
    if (hit) return hit;
  }

  const business = exact(input.businessDefault);
  if (business) return business;

  const fallback =
    pool.find((c) => c.canonical === DEFAULT_LOCALE) ??
    pool.find((c) => c.canonical !== PSEUDO_LOCALE);
  if (!fallback) throw new Error('negotiateLocale: no supported locale to fall back to');
  return fallback.tag;
}
