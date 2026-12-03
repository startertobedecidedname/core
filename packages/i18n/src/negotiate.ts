import { DEFAULT_LOCALE, LOCALES, PSEUDO_LOCALE, type Locale } from './locales.js';

// Accept-Language is untrusted input: read a bounded part of it.
const MAX_HEADER_LENGTH = 1024;
const MAX_ENTRIES = 32;
const QVALUE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

// Macrolanguage codes that name the same written language as a supported individual code.
// `no` (Norwegian) is written as Bokmål, `nb`, in practice and in CLDR.
const LANGUAGE_ALIASES: Record<string, string> = { no: 'nb' };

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
    // q-values are compared as integer thousandths.
    let q = 1000;
    let valid = true;
    for (const param of params) {
      const [name = '', value = ''] = param.split('=').map((s) => s.trim());
      if (name.toLowerCase() !== 'q') continue;
      if (!QVALUE.test(value)) valid = false;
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

function describe(tag: string): Candidate | undefined {
  const c = canonical(tag);
  if (c === undefined) return undefined;
  const max = new Intl.Locale(c).maximize();
  return {
    tag,
    canonical: c,
    language: LANGUAGE_ALIASES[max.language] ?? max.language,
    script: max.script,
  };
}

/**
 * Finds the supported locale for one requested tag: an exact match, then a match on a truncated
 * tag in the same script (RFC 4647 lookup: `zh-Hant-TW` → `zh-Hant`, but never `zh-TW` → `zh`,
 * which is Simplified), then a supported locale with the same
 * language and script (`pt-PT` → `pt-BR`, `zh-TW` → `zh-Hant`, never `zh-Hans`; `no` → `nb`).
 * The pseudo-locale is never matched here.
 */
function match(requested: string, pool: Candidate[]): string | undefined {
  const req = describe(requested);
  if (req === undefined) return undefined;
  const real = pool.filter((c) => c.canonical !== PSEUDO_LOCALE);
  const subtags = req.canonical.split('-');
  for (let n = subtags.length; n > 0; n--) {
    const prefix = subtags.slice(0, n).join('-').toLowerCase();
    // A shorter tag can mean another script (`zh` is `zh-Hans`, `sr` is `sr-Cyrl`): skip it.
    const hit = real.find((c) => c.canonical.toLowerCase() === prefix && c.script === req.script);
    if (hit) return hit.tag;
  }
  const same = real
    .filter((c) => c.language === req.language && c.script === req.script)
    // The shortest tag is the most general one (`pt` before `pt-BR`).
    .sort((a, b) => a.canonical.length - b.canonical.length)[0];
  return same?.tag;
}

export interface NegotiationInput {
  /** The locale the user picked explicitly (switcher, saved preference). */
  userChoice?: string | undefined;
  /** The raw `Accept-Language` header. */
  acceptLanguage?: string | undefined;
  /** The business's default locale, possibly region-qualified (`es-MX`). */
  businessDefault?: string | undefined;
}

/**
 * Chooses the locale for a customer (ARCHITECTURE §6), each step with the same matcher: the
 * user's explicit choice, else the best `Accept-Language` entry, else the business default, else
 * `en` (or, for a list without `en`, its first locale that is not the pseudo-locale). The
 * pseudo-locale is served only when the user's explicit choice is exactly it. Returns a tag
 * spelled as in `supported`.
 */
export function negotiateLocale(input: NegotiationInput): Locale;
export function negotiateLocale<const L extends string>(
  input: NegotiationInput,
  supported: readonly L[],
): L;
export function negotiateLocale(
  input: NegotiationInput,
  supported: readonly string[] = LOCALES,
): string {
  const pool = supported.flatMap((tag) => describe(tag) ?? []);

  if (input.userChoice !== undefined) {
    const pseudo = pool.find(
      (c) => c.canonical === PSEUDO_LOCALE && c.canonical === canonical(input.userChoice ?? ''),
    );
    if (pseudo) return pseudo.tag;
    const chosen = match(input.userChoice, pool);
    if (chosen) return chosen;
  }

  for (const tag of parseAcceptLanguage(input.acceptLanguage)) {
    // `*` accepts any language: the business default (or the last resort) satisfies it.
    if (tag === '*') break;
    const hit = match(tag, pool);
    if (hit) return hit;
  }

  if (input.businessDefault !== undefined) {
    const business = match(input.businessDefault, pool);
    if (business) return business;
  }

  const fallback =
    pool.find((c) => c.canonical === DEFAULT_LOCALE) ??
    pool.find((c) => c.canonical !== PSEUDO_LOCALE);
  if (!fallback) throw new Error('negotiateLocale: no supported locale to fall back to');
  return fallback.tag;
}
