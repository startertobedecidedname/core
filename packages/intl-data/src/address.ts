// The international address model (ARCHITECTURE §6): free-form lines plus optional locality,
// region and postal code, and a strict ISO country code. Only the country code is validated
// strictly; the rest is checked for shape (types and the number of lines) and stored exactly as
// given: never trimmed, re-cased or re-ordered.
import { ADDRESS_FORMATS, DEFAULT_ADDRESS_FORMAT } from './address-formats.js';
import { isCountryCode, type CountryCode } from './countries.js';

export interface GeoPoint {
  /** Degrees, -90 to 90. */
  lat: number;
  /** Degrees, -180 to 180. */
  lng: number;
}

export interface Address {
  /** 1 to 4 free-form lines, in the order the person wrote them. */
  lines: readonly string[];
  locality?: string;
  region?: string;
  postalCode?: string;
  /** ISO 3166-1 alpha-2, upper case. */
  countryCode: CountryCode;
  geo?: GeoPoint;
}

export const MAX_ADDRESS_LINES = 4;

export type AddressIssueCode =
  'not_an_object' | 'invalid_lines' | 'invalid_field' | 'invalid_country' | 'invalid_geo';

export interface AddressIssue {
  /** The field: `lines`, `lines.2`, `locality`, `region`, `postalCode`, `countryCode`, `geo`. */
  path: string;
  code: AddressIssueCode;
}

/** An input that is not an address. Holds the issues, never the address text. */
export class AddressError extends Error {
  override readonly name = 'AddressError';

  constructor(readonly issues: readonly AddressIssue[]) {
    super(`Invalid address: ${issues.map((i) => `${i.path} ${i.code}`).join(', ')}`);
  }
}

const OPTIONAL_FIELDS = ['locality', 'region', 'postalCode'] as const;

/**
 * Checks an untrusted value (a request body, a JSON column) and returns a clean Address: the
 * known fields only, with every string exactly as given. Throws AddressError listing every issue.
 * `null` for an optional field means absent.
 */
export function parseAddress(input: unknown): Address {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new AddressError([{ path: '', code: 'not_an_object' }]);
  }
  const value = input as Record<string, unknown>;
  const issues: AddressIssue[] = [];

  // Each property is read once, so a value cannot change between the check and the copy.
  const { lines, countryCode, geo } = value;
  const copiedLines: string[] = [];
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > MAX_ADDRESS_LINES) {
    issues.push({ path: 'lines', code: 'invalid_lines' });
  } else {
    // An index loop, not forEach, so a hole in a sparse array is checked too.
    for (let i = 0; i < lines.length; i += 1) {
      const line: unknown = lines[i];
      if (typeof line === 'string') copiedLines.push(line);
      else issues.push({ path: `lines.${String(i)}`, code: 'invalid_lines' });
    }
  }

  const address: { -readonly [K in keyof Address]?: Address[K] } = {};
  for (const field of OPTIONAL_FIELDS) {
    const v = value[field];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') address[field] = v;
    else issues.push({ path: field, code: 'invalid_field' });
  }

  if (!isCountryCode(countryCode)) {
    issues.push({ path: 'countryCode', code: 'invalid_country' });
  }

  if (geo !== undefined && geo !== null) {
    const { lat, lng } = geo as { lat?: unknown; lng?: unknown };
    const ok =
      typeof geo === 'object' &&
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180;
    if (ok) address.geo = { lat, lng };
    else issues.push({ path: 'geo', code: 'invalid_geo' });
  }

  if (issues.length > 0 || !isCountryCode(countryCode)) throw new AddressError(issues);
  return { lines: copiedLines, ...address, countryCode };
}

export interface FormatAddressOptions {
  /** Add the country's name as the last line, in this locale (for mail sent abroad). */
  countryNameLocale?: string;
}

type Token = { field: 'A' | 'C' | 'S' | 'Z' | 'other' } | { literal: string };

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  const re = /%(.)/g;
  let last = 0;
  for (let m = re.exec(line); m !== null; m = re.exec(line)) {
    if (m.index > last) tokens.push({ literal: line.slice(last, m.index) });
    const code = m[1] ?? '';
    tokens.push({
      field: code === 'A' || code === 'C' || code === 'S' || code === 'Z' ? code : 'other',
    });
    last = re.lastIndex;
  }
  if (last < line.length) tokens.push({ literal: line.slice(last) });
  return tokens;
}

// A letter outside the Latin script (Han, Kana, Hangul, Cyrillic, Arabic...).
const NON_LATIN_LETTER = /(?=\p{L})\P{Script=Latin}/u;

/**
 * The address as display lines, in the country's conventional order (ARCHITECTURE §6: display
 * follows a per-country format table; the stored address is never re-ordered). Blank lines and
 * separators next to empty fields are dropped. Where the country has a Latin-script format and
 * the address has no letters from another script, that format is used.
 */
export function formatAddress(address: Address, options: FormatAddressOptions = {}): string[] {
  const clean = parseAddress(address);
  const [native, latin] = ADDRESS_FORMATS[clean.countryCode] ?? [DEFAULT_ADDRESS_FORMAT];
  const text = [...clean.lines, clean.locality, clean.region, clean.postalCode].join('\n');
  const format = latin !== undefined && !NON_LATIN_LETTER.test(text) ? latin : native;

  const streetLines = clean.lines.map((l) => l.trim()).filter((l) => l !== '');
  const valueOf = (field: 'A' | 'C' | 'S' | 'Z' | 'other', inline: boolean): string => {
    switch (field) {
      case 'A':
        return inline ? streetLines.join(', ') : streetLines.join('\n');
      case 'C':
        return clean.locality?.trim() ?? '';
      case 'S':
        return clean.region?.trim() ?? '';
      case 'Z':
        return clean.postalCode?.trim() ?? '';
      case 'other':
        return '';
    }
  };

  const out: string[] = [];
  for (const templateLine of format.split('%n')) {
    const tokens = tokenize(templateLine);
    const inline = tokens.length > 1; // %A shares the line: its lines are joined with ", "
    // Literals are separators. Before the first field, a literal is a prefix (such as a postal
    // mark) shown only with that field. Between fields, only the separator right before the next
    // filled field is shown, and only when a field before it was filled too. So no separator
    // ever sits next to an empty field.
    let rendered = '';
    let prefix = '';
    let separator = '';
    let seenField = false;
    let anyFilled = false;
    let lastFieldFilled = false;
    for (const token of tokens) {
      if ('literal' in token) {
        if (seenField) separator = token.literal;
        else prefix += token.literal;
        continue;
      }
      const value = valueOf(token.field, inline);
      if (value !== '') {
        if (!seenField) rendered += prefix;
        else if (anyFilled) rendered += separator;
        rendered += value;
        anyFilled = true;
      }
      lastFieldFilled = value !== '';
      seenField = true;
      separator = '';
    }
    if (!seenField)
      rendered = prefix; // a fixed line, such as a territory name
    else if (lastFieldFilled) rendered += separator; // a suffix right after the last field
    for (const line of rendered.split('\n')) {
      const trimmed = line.trim();
      if (trimmed !== '') out.push(trimmed);
    }
  }

  // A field the person filled in but the country's format has no place for (some formats have no
  // locality or postal code) is still shown, after the rest, so nothing they typed is hidden.
  for (const field of ['C', 'S', 'Z'] as const) {
    const value = valueOf(field, true);
    if (value !== '' && !format.includes(`%${field}`)) out.push(value);
  }

  if (options.countryNameLocale !== undefined) {
    const name = new Intl.DisplayNames(options.countryNameLocale, { type: 'region' }).of(
      clean.countryCode,
    );
    if (name !== undefined && name !== clean.countryCode) out.push(name);
  }
  return out;
}
