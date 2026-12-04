// Phone numbers on the server (ARCHITECTURE §6): stored as E.164, parsed and validated with
// libphonenumber-js using its full ("max") metadata, so validation checks each country's number
// ranges and not only lengths. The business's country is the default region for numbers typed
// without "+". There is no country allow-list: every country the metadata knows is accepted.
// This is the only check that decides whether a number is stored; browser and app bundles use
// `@platform/intl-data/phone-client`, which is smaller and looser, for instant feedback only.
import {
  isSupportedCountry,
  ParseError,
  parsePhoneNumberWithError,
  validatePhoneNumberLength,
} from 'libphonenumber-js/max';

import { createPhoneApi } from './phone-core.js';

export type { E164, PhoneFormat, PhoneParseError, PhoneParseResult } from './phone-core.js';

// Named imports, not the whole namespace, so a bundler keeps only what the API uses.
export const { parsePhone, isE164, formatPhone } = createPhoneApi({
  isSupportedCountry,
  ParseError,
  parsePhoneNumberWithError,
  validatePhoneNumberLength,
});
