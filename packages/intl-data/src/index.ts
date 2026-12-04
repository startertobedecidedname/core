// International data (ARCHITECTURE §6): countries and their defaults, and the free-form
// international address model. No I/O. Phone numbers have their own entry points, so that the
// metadata is chosen deliberately: `@platform/intl-data/phone` on the server (full metadata) and
// `@platform/intl-data/phone-client` in browser and app bundles (small metadata).
export {
  COUNTRY_CODES,
  UnknownCountryError,
  countryDefaults,
  isCountryCode,
  toCountryCode,
  type CountryCode,
  type CountryDefaults,
  type IsoWeekday,
  type TaxMode,
} from './countries.js';
export type { E164, PhoneFormat, PhoneParseError, PhoneParseResult } from './phone-core.js';
export {
  AddressError,
  MAX_ADDRESS_LINES,
  formatAddress,
  parseAddress,
  type Address,
  type AddressIssue,
  type AddressIssueCode,
  type FormatAddressOptions,
  type GeoPoint,
} from './address.js';
