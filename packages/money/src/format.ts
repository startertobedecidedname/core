import { currencyExponent, type CurrencyCode } from './currencies.js';
import { MoneyParseError } from './errors.js';
import { money, type Money } from './money.js';

const MAX = BigInt(Number.MAX_SAFE_INTEGER);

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
  /** How the currency is shown. Default `symbol`. */
  currencyDisplay?: 'symbol' | 'narrowSymbol' | 'code' | 'name';
}

// Formatters are costly to build, so they are cached. Locales come from viewers, so the cache is
// bounded: past the limit it is cleared rather than allowed to grow without end.
const FORMATTER_CACHE_LIMIT = 256;
const formatters = new Map<string, Intl.NumberFormat>();

function formatter(locale: string, currency: CurrencyCode, options: FormatOptions) {
  const display = options.currencyDisplay ?? 'symbol';
  const key = `${locale}\u0000${currency}\u0000${display}`;
  let nf = formatters.get(key);
  if (!nf) {
    const digits = currencyExponent(currency);
    nf = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      currencyDisplay: display,
      // Always the ISO exponent: locale data sometimes shows fewer digits (IRR with 0), which
      // would hide minor units, or more, which would invent them.
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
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

interface LocaleSymbols {
  decimals: ReadonlySet<string>;
  groups: ReadonlySet<string>;
  minus: ReadonlySet<string>;
  /** Locale digit -> ASCII digit. ASCII digits are always accepted too. */
  digits: ReadonlyMap<string, string>;
}

const SPACES = [' ', ' ', ' ', ' '];
// Characters typed (or pasted) that look like a locale's separator, accepted in its place.
const LOOKALIKES: Readonly<Record<string, readonly string[]>> = {
  '٫': ['.'], // Arabic decimal separator
  '٬': [','], // Arabic thousands separator
  '’': ["'"], // right single quotation mark, used for grouping in de-CH
  "'": ['’'],
};
// Bidirectional marks that Intl puts around numbers in right-to-left locales.
const IGNORED = /[؜‎‏]/g;

const symbolsCache = new Map<string, LocaleSymbols>();

function symbolsFor(locale: string): LocaleSymbols {
  const cached = symbolsCache.get(locale);
  if (cached) return cached;
  const parts = new Intl.NumberFormat(locale, { useGrouping: true }).formatToParts(
    '-1234567.5' as `${number}`,
  );
  const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.';
  const group = parts.find((p) => p.type === 'group')?.value;
  const minusSign = parts.find((p) => p.type === 'minusSign')?.value ?? '-';

  const withLookalikes = (symbol: string) =>
    SPACES.includes(symbol) ? SPACES : [symbol, ...(LOOKALIKES[symbol] ?? [])];
  const decimals = new Set(withLookalikes(decimal));
  const groups = new Set(group === undefined ? [] : withLookalikes(group));
  for (const d of decimals) groups.delete(d); // a character is never both

  const plain = new Intl.NumberFormat(locale, { useGrouping: false });
  const digits = new Map<string, string>();
  for (let i = 0; i <= 9; i++) {
    digits.set(String(i), String(i));
    digits.set(plain.format(BigInt(i)), String(i));
  }

  const symbols: LocaleSymbols = {
    decimals,
    groups,
    minus: new Set(['-', '−', minusSign.replace(IGNORED, '')]),
    digits,
  };
  if (symbolsCache.size >= FORMATTER_CACHE_LIMIT) symbolsCache.clear();
  symbolsCache.set(locale, symbols);
  return symbols;
}

/** Group lengths that a locale could have written: 1,234,567 or the Indian 12,34,567. */
function validGrouping(groups: readonly string[]): boolean {
  if (groups.length === 1) return true;
  const first = groups[0] ?? '';
  const last = groups[groups.length - 1] ?? '';
  const middle = groups.slice(1, -1);
  if (last.length !== 3) return false;
  const size = middle[0]?.length ?? 3;
  if (size !== 2 && size !== 3) return false;
  if (!middle.every((g) => g.length === size)) return false;
  return first.length >= 1 && first.length <= size;
}

/**
 * Parses an amount typed in the viewer's locale into minor units of `currency` (ARCHITECTURE §4).
 * Accepts the locale's digits (and ASCII digits), its decimal and group separators (and common
 * look-alikes), and a leading sign. Refuses, with a MoneyParseError code:
 * - `empty`: nothing typed;
 * - `invalid`: anything else, including currency symbols, exponents and grouping that does not
 *   fit the locale (so "1,5" in en-US is refused rather than read as 15);
 * - `too_many_decimals`: more decimals than the currency has (never rounded);
 * - `overflow`: outside the safe-integer range of minor units.
 */
export function parse(text: string, currency: CurrencyCode, locale: string): Money {
  const exponent = currencyExponent(currency);
  const symbols = symbolsFor(locale);
  let rest = text.replace(IGNORED, '').trim();
  if (rest === '') throw new MoneyParseError('empty');

  let negative = false;
  const first = rest.charAt(0);
  if (symbols.minus.has(first)) {
    negative = true;
    rest = rest.slice(1);
  } else if (first === '+') {
    rest = rest.slice(1);
  }

  const integerGroups: string[] = [];
  let group = '';
  let fraction: string | undefined;
  for (const ch of rest) {
    const digit = symbols.digits.get(ch);
    if (digit !== undefined) {
      if (fraction === undefined) {
        group += digit;
      } else {
        fraction += digit;
      }
    } else if (symbols.decimals.has(ch) && fraction === undefined) {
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
    if (integerGroups.some((g) => g === '') || !validGrouping(integerGroups)) {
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
