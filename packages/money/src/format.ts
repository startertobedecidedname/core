import { currencyExponent, type CurrencyCode } from './currencies.js';
import { InvalidLocaleError, MoneyParseError } from './errors.js';
import { money, type Money } from './money.js';

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

/** Runs an Intl constructor; an invalid locale (it comes from the viewer) is an InvalidLocaleError. */
function intl<T>(locale: unknown, build: () => T): T {
  if (typeof locale !== 'string') throw new InvalidLocaleError();
  try {
    return build();
  } catch (error) {
    if (error instanceof RangeError) throw new InvalidLocaleError();
    throw error;
  }
}

/**
 * The exact decimal text of an amount in major units, with exactly the currency's number of
 * decimals and `.` as the separator: USD 123456 -> "1234.56", JPY 5 -> "5", KWD -1 -> "-0.001".
 * For adapters whose provider takes decimal strings; for people, use `format`.
 */
export function toDecimalString(value: Money): string {
  const { amountMinor, currency } = money(value.amountMinor, value.currency); // validates
  const exponent = currencyExponent(currency);
  const digits = String(Math.abs(amountMinor)).padStart(exponent + 1, '0');
  const sign = amountMinor < 0 ? '-' : '';
  if (exponent === 0) return sign + digits;
  return `${sign}${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

export interface FormatOptions {
  /**
   * How the currency is shown. Default `symbol`. The spelled-out `name` form is not offered:
   * Intl splits the number around the currency name in some locales ("KWD 1,234.56 Kuwaiti
   * dinars7" in en-DE), which hides a digit.
   */
  currencyDisplay?: 'symbol' | 'narrowSymbol' | 'code';
}

const DISPLAYS: ReadonlySet<string> = new Set(['symbol', 'narrowSymbol', 'code']);

// Formatters are costly to build, so they are cached. Locales come from viewers, so the cache is
// bounded: past the limit it is cleared rather than allowed to grow without end.
const FORMATTER_CACHE_LIMIT = 256;
const formatters = new Map<string, Intl.NumberFormat>();

function formatter(locale: string, currency: CurrencyCode, options: FormatOptions) {
  if (typeof locale !== 'string') throw new InvalidLocaleError(); // before the cache lookup
  const display = options.currencyDisplay ?? 'symbol';
  if (!DISPLAYS.has(display)) throw new TypeError('Unsupported currencyDisplay');
  const key = `${locale}\u0000${currency}\u0000${display}`;
  let nf = formatters.get(key);
  if (!nf) {
    const digits = currencyExponent(currency);
    nf = intl(
      locale,
      () =>
        new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          currencyDisplay: display,
          // Always the ISO exponent: locale data sometimes shows fewer digits (IRR with 0), which
          // would hide minor units, or more, which would invent them.
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        }),
    );
    if (formatters.size >= FORMATTER_CACHE_LIMIT) formatters.clear();
    formatters.set(key, nf);
  }
  return nf;
}

/**
 * Formats an amount for a person, with `Intl.NumberFormat` in the viewer's locale (ARCHITECTURE
 * §4: the locale from the viewer, the currency from the business). Exact for every safe amount:
 * the formatter gets a decimal string, never a float.
 */
export function format(value: Money, locale: string, options: FormatOptions = {}): string {
  const text = toDecimalString(value) as `${number}`;
  return formatter(locale, value.currency, options).format(text);
}

// The decimal numbering systems whose digits parse() reads, besides the locale's own: ASCII, and
// the scripts people type amounts in (Arabic-Indic, Persian, Devanagari, Bengali, full-width digits
// from CJK input methods, and others). One amount must use a single system.
const NUMBERING_SYSTEMS = [
  'latn', 'arab', 'arabext', 'beng', 'deva', 'fullwide', 'gujr', 'guru', 'khmr', 'knda', 'laoo',
  'mlym', 'mymr', 'orya', 'tamldec', 'telu', 'thai', 'tibt',
]; // prettier-ignore

/** Digit character -> [value, numbering system]. */
const DIGITS: ReadonlyMap<string, readonly [number, string]> = (() => {
  const map = new Map<string, readonly [number, string]>();
  for (const system of NUMBERING_SYSTEMS) {
    const nf = new Intl.NumberFormat(`en-u-nu-${system}`, { useGrouping: false });
    for (let value = 0; value <= 9; value++) map.set(nf.format(BigInt(value)), [value, system]);
  }
  return map;
})();

interface LocaleSymbols {
  decimals: ReadonlySet<string>;
  groups: ReadonlySet<string>;
  minus: ReadonlySet<string>;
  /** Digits in the last group, and in each group before it (3 and 3; 3 and 2 in en-IN). */
  primaryGroup: number;
  secondaryGroup: number;
  /** The locale's own digits, which it may use even if not in NUMBERING_SYSTEMS. */
  ownDigits: ReadonlyMap<string, readonly [number, string]>;
  /** The locale writes the minus sign after the number (fy: "1,50-"). */
  minusLast: boolean;
  /** Separators and group sizes, to tell two conventions apart. */
  signature: string;
}

const SPACES = [' ', ' ', ' ', ' '];
// Characters typed (or pasted) that look like a locale's separator, accepted in its place. The
// ASCII comma is deliberately not accepted for the Arabic group separator: it looks like the
// Arabic decimal separator, and "1,500" would then read as 1500 instead of 1.5 (a 1000x error in
// the Arab-region three-decimal currencies).
const LOOKALIKES: Readonly<Record<string, readonly string[]>> = {
  '٫': ['.'], // Arabic decimal separator
  '’': ["'"], // right single quotation mark, used for grouping in de-CH
  "'": ['’'],
};
// Decimal separators that may start an amount (".5").
const BARE_DECIMALS: ReadonlySet<string> = new Set(['.', ',', '٫']);
// Bidirectional marks that Intl puts around numbers in right-to-left locales.
const IGNORED = /[؜‎‏]/g;

const symbolsCache = new Map<string, LocaleSymbols>();

/**
 * The separators of one of the locale's two number conventions: its plain numbers, or its
 * currency amounts. Some locales differ between the two (en-DE writes 1.234,5 but KWD 1,234.500),
 * so parse() reads with both and refuses text they would read differently.
 */
function symbolsFor(locale: string, currency?: CurrencyCode): LocaleSymbols {
  if (typeof locale !== 'string') throw new InvalidLocaleError(); // before the cache lookup
  const key = `${locale}\u0000${currency ?? ''}`;
  const cached = symbolsCache.get(key);
  if (cached) return cached;
  const nf = intl(locale, () =>
    currency === undefined
      ? new Intl.NumberFormat(locale, { useGrouping: true })
      : new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          currencyDisplay: 'code',
          // A decimal is always shown, so its separator is known even for JPY.
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }),
  );
  const parts = nf.formatToParts('-1234567890.5' as `${number}`);
  const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.';
  const group = parts.find((p) => p.type === 'group')?.value;
  const minusSign = parts.find((p) => p.type === 'minusSign')?.value ?? '-';
  // Sizes in characters, not UTF-16 code units: some digit sets lie outside the BMP (Chakma, Adlam).
  const integerSizes = parts
    .filter((p) => p.type === 'integer')
    .map((p) => Array.from(p.value).length);

  const withLookalikes = (symbol: string) =>
    SPACES.includes(symbol) ? SPACES : [symbol, ...(LOOKALIKES[symbol] ?? [])];
  const decimals = new Set(withLookalikes(decimal));
  const groups = new Set(group === undefined ? [] : withLookalikes(group));
  for (const d of decimals) groups.delete(d); // a character is never both

  const ownDigits = new Map<string, readonly [number, string]>();
  const plain = new Intl.NumberFormat(locale, { useGrouping: false });
  for (let value = 0; value <= 9; value++) {
    ownDigits.set(plain.format(BigInt(value)), [value, 'own']);
  }

  const primaryGroup = integerSizes.at(-1) ?? 3;
  const secondaryGroup = integerSizes.length > 2 ? (integerSizes.at(-2) ?? 3) : 3;
  const symbols: LocaleSymbols = {
    decimals,
    groups,
    minus: new Set(['-', '\u2212', minusSign.replace(IGNORED, '')]),
    primaryGroup,
    secondaryGroup,
    ownDigits,
    minusLast:
      parts.findIndex((p) => p.type === 'minusSign') > parts.findIndex((p) => p.type === 'integer'),
    signature: [...decimals, '|', ...groups, '|', primaryGroup, secondaryGroup].join(''),
  };
  if (symbolsCache.size >= FORMATTER_CACHE_LIMIT) symbolsCache.clear();
  symbolsCache.set(key, symbols);
  return symbols;
}

/**
 * Group sizes the locale writes, never a mix: 1,234,567 in en-US; in en-IN both 12,34,567 (its
 * own) and 1,234,567 (also common there). So Indian grouping is refused in en-US, and "1.00.000"
 * (a dropped digit) is refused in de-DE.
 */
function validGrouping(groups: readonly string[], symbols: LocaleSymbols): boolean {
  if (groups.length === 1) return true;
  const first = groups[0] ?? '';
  const last = groups[groups.length - 1] ?? '';
  const middle = groups.slice(1, -1);
  if (last.length !== symbols.primaryGroup) return false;
  const size = middle[0]?.length ?? symbols.primaryGroup;
  if (size !== symbols.secondaryGroup && size !== symbols.primaryGroup) return false;
  if (!middle.every((g) => g.length === size)) return false;
  // No locale writes a leading zero group ("0,001" or "0.500"): refused, as it is never a number.
  return first.length >= 1 && first.length <= size && !first.startsWith('0');
}

/**
 * Parses an amount typed in the viewer's locale into minor units of `currency` (ARCHITECTURE §4).
 * Accepts the locale's digits, ASCII digits and other common decimal digit sets (one set per
 * amount), its decimal and group separators (and safe look-alikes), and a leading sign.
 * Refuses, with a MoneyParseError code:
 * - `empty`: nothing typed;
 * - `invalid`: anything else, including currency symbols, exponents, mixed digit sets and
 *   grouping that the locale does not write (so "1,5" in en-US is refused rather than read as 15,
 *   and Indian grouping is refused outside Indian locales);
 * - `too_many_decimals`: more decimals than the currency has (never rounded);
 * - `overflow`: outside the safe-integer range of minor units.
 * Where the locale writes plain numbers and currency amounts differently, text that the two
 * conventions would read as different amounts is refused as `invalid`.
 * An invalid locale throws InvalidLocaleError.
 */
export function parse(text: string, currency: CurrencyCode, locale: string): Money {
  const exponent = currencyExponent(currency);
  const asCurrency = symbolsFor(locale, currency);
  const asNumber = symbolsFor(locale);
  if (asCurrency.signature === asNumber.signature) {
    return parseWith(text, currency, exponent, asCurrency);
  }
  // The two conventions differ. Accept text that only one of them reads, or that both read to the
  // same amount; refuse text they read differently ("12.500" KWD in en-DE: 12.5 or 12 500).
  let first: Money | undefined;
  let firstError: unknown;
  try {
    first = parseWith(text, currency, exponent, asCurrency);
  } catch (error) {
    // Too many decimals in the convention the viewer sees is final: "12.995" EUR in en-DE is
    // never read as 12 995 by the other convention.
    if (error instanceof MoneyParseError && error.code === 'too_many_decimals') throw error;
    firstError = error;
  }
  let second: Money | undefined;
  try {
    second = parseWith(text, currency, exponent, asNumber);
  } catch {
    // Only the currency convention's error is reported, below.
  }
  if (first && second && first.amountMinor !== second.amountMinor) {
    throw new MoneyParseError('invalid');
  }
  const result = first ?? second;
  if (result) return result;
  throw firstError;
}

function parseWith(
  text: string,
  currency: CurrencyCode,
  exponent: number,
  symbols: LocaleSymbols,
): Money {
  let rest = text.replace(IGNORED, '').trim();
  if (rest === '') throw new MoneyParseError('empty');

  let negative = false;
  const first = rest.charAt(0);
  if (symbols.minus.has(first)) {
    negative = true;
    rest = rest.slice(1);
  } else if (first === '+') {
    rest = rest.slice(1);
  } else if (symbols.minusLast && symbols.minus.has(rest.slice(-1))) {
    negative = true; // some locales write the sign last (fy: "1,50-")
    rest = rest.slice(0, -1);
  }

  const integerGroups: string[] = [];
  let group = '';
  let fraction: string | undefined;
  let system: string | undefined;
  for (const ch of rest) {
    const digit = DIGITS.get(ch) ?? symbols.ownDigits.get(ch);
    if (digit !== undefined) {
      const [value, digitSystem] = digit;
      if (system !== undefined && system !== digitSystem) throw new MoneyParseError('invalid');
      system = digitSystem;
      if (fraction === undefined) group += String(value);
      else fraction += String(value);
    } else if (symbols.decimals.has(ch) && fraction === undefined) {
      // ".5" is fine, but a symbol used as a decimal (the cifrão in pt-CV: "1234$56") needs a
      // digit before it, or a typed "$5" would read as 0.5.
      if (integerGroups.length === 0 && group === '' && !BARE_DECIMALS.has(ch)) {
        throw new MoneyParseError('invalid');
      }
      fraction = '';
    } else if (symbols.groups.has(ch) && fraction === undefined) {
      integerGroups.push(group);
      group = '';
    } else {
      throw new MoneyParseError('invalid');
    }
  }
  integerGroups.push(group);

  const integer = integerGroups.join('');
  if (integerGroups.length > 1) {
    if (integerGroups.some((g) => g === '') || !validGrouping(integerGroups, symbols)) {
      throw new MoneyParseError('invalid');
    }
  }
  if (fraction === undefined ? integer === '' : fraction === '') {
    throw new MoneyParseError('invalid'); // "-", ".", "1."
  }
  const fractionDigits = fraction ?? '';
  if (fractionDigits.length > exponent) throw new MoneyParseError('too_many_decimals');

  const minor =
    BigInt(integer === '' ? '0' : integer) * 10n ** BigInt(exponent) +
    BigInt(fractionDigits.padEnd(exponent, '0') || '0');
  if (minor > MAX) throw new MoneyParseError('overflow');
  return money(negative ? -minor : minor, currency);
}
