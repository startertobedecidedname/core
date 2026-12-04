// Input checks for business records. Format checks only: the currency table (packages/money) and
// the country list (packages/intl-data) replace the code and country checks once those packages
// land. The database repeats the format checks as CHECK constraints.

export class InvalidInputError extends Error {
  readonly code = 'invalid_input';
  constructor(readonly field: string) {
    super(`invalid ${field}`);
    this.name = 'InvalidInputError';
  }
}

export function checkName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 200) throw new InvalidInputError('name');
  return trimmed;
}

/** ISO 3166-1 alpha-2, upper case. */
export function checkCountry(country: string): string {
  if (!/^[A-Z]{2}$/.test(country)) throw new InvalidInputError('country');
  return country;
}

/** ISO 4217 alphabetic code, upper case. */
export function checkCurrency(currency: string): string {
  if (!/^[A-Z]{3}$/.test(currency)) throw new InvalidInputError('currency');
  return currency;
}

/**
 * An IANA zone name the runtime knows, with its case fixed (`europe/lisbon` becomes `Europe/Lisbon`).
 * Fixed offsets such as "+05:45" are refused.
 */
export function checkTimezone(timezone: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(timezone) || timezone.length > 64) {
    throw new InvalidInputError('timezone');
  }
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat('en', { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    throw new InvalidInputError('timezone');
  }
  // Fix the case only. The runtime's own name can be an older alias (it resolves Asia/Kathmandu to
  // Asia/Katmandu and Europe/Kyiv to Europe/Kiev), so a different name is kept as given.
  return resolved.toLowerCase() === timezone.toLowerCase() ? resolved : timezone;
}

/** A BCP 47 language tag, stored in canonical form. */
export function checkLocale(locale: string): string {
  let canonical: string | undefined;
  try {
    canonical = Intl.getCanonicalLocales(locale)[0];
  } catch {
    throw new InvalidInputError('locale');
  }
  if (canonical === undefined || !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(canonical)) {
    throw new InvalidInputError('locale');
  }
  if (canonical.length > 35) throw new InvalidInputError('locale');
  return canonical;
}
