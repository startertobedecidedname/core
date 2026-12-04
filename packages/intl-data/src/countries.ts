import { toCurrencyCode, type CurrencyCode } from '@platform/money';

import { COUNTRY_DATA } from './countries-data.js';

/** An ISO 3166-1 alpha-2 code (upper case), e.g. "PT", "JP", "KW". */
export type CountryCode = keyof typeof COUNTRY_DATA;

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * How a business in the country shows prices by default:
 * - `inclusive`: shelf prices include tax (the common rule for consumer prices in most countries);
 * - `exclusive`: tax is added at checkout.
 * A business always sets its own tax rates and mode (ARCHITECTURE §6); this is only the starting
 * value in onboarding.
 */
export type TaxMode = 'inclusive' | 'exclusive';

/**
 * Countries whose default is tax-exclusive pricing; every other country defaults to inclusive.
 * Product-lead ruling, 2026-12-03 (ARCHITECTURE §6): the US and Canada only, and the business can
 * override it.
 */
const TAX_EXCLUSIVE_COUNTRIES: ReadonlySet<CountryCode> = new Set<CountryCode>(['US', 'CA']);

export interface CountryDefaults {
  code: CountryCode;
  /** The country's currency, or null where it has none (Antarctica). */
  currency: CurrencyCode | null;
  /** The likely language, as a BCP 47 tag such as "pt-PT" or "sr-RS". */
  locale: string;
  firstDayOfWeek: IsoWeekday;
  taxMode: TaxMode;
}

/** Every ISO 3166-1 alpha-2 code, sorted. */
export const COUNTRY_CODES: readonly CountryCode[] = Object.freeze(
  (Object.keys(COUNTRY_DATA) as CountryCode[]).sort(),
);

/** True for an ISO 3166-1 alpha-2 code, exactly as ISO writes it (upper case). */
export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === 'string' && Object.hasOwn(COUNTRY_DATA, value);
}

/** A code that is not an ISO 3166-1 alpha-2 country. */
export class UnknownCountryError extends Error {
  override readonly name = 'UnknownCountryError';
  readonly code = 'unknown_country';

  /** The rejected value, kept only when it looks like a code; free text may be personal data. */
  readonly country: string | undefined;

  constructor(country: unknown) {
    const shown =
      typeof country === 'string' && /^[A-Za-z]{2,3}$/.test(country) ? country : undefined;
    super(`Unknown ISO 3166-1 alpha-2 country code${shown === undefined ? '' : `: ${shown}`}`);
    this.country = shown;
  }
}

/** Narrows a string to a country code, or throws UnknownCountryError. */
export function toCountryCode(value: string): CountryCode {
  if (!isCountryCode(value)) throw new UnknownCountryError(value);
  return value;
}

/** The defaults a new business in `country` starts with. */
export function countryDefaults(country: CountryCode): CountryDefaults {
  if (!isCountryCode(country)) throw new UnknownCountryError(country);
  const [currency, locale, firstDayOfWeek] = COUNTRY_DATA[country];
  return {
    code: country,
    currency: currency === null ? null : toCurrencyCode(currency),
    locale,
    firstDayOfWeek,
    taxMode: TAX_EXCLUSIVE_COUNTRIES.has(country) ? 'exclusive' : 'inclusive',
  };
}
