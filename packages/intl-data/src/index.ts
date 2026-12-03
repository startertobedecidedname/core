// International data (ARCHITECTURE §6): countries and their defaults, E.164 phone numbers, and
// the free-form international address model. No I/O.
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
export {
  formatPhone,
  isE164,
  parsePhone,
  type E164,
  type PhoneFormat,
  type PhoneParseError,
  type PhoneParseResult,
} from './phone.js';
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
