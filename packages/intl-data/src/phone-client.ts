// Phone numbers in browser and app bundles (ARCHITECTURE §6): the same API as the server's, built
// over libphonenumber-js's small ("min") metadata, which checks number lengths but not each
// country's number ranges. Use it for instant feedback and display while typing. It may accept a
// number the server refuses, never the reverse for a valid number; the server always validates
// again with the full metadata before anything is stored or sent.
import {
  isSupportedCountry,
  ParseError,
  parsePhoneNumberWithError,
  validatePhoneNumberLength,
} from 'libphonenumber-js/min';

import { createPhoneApi } from './phone-core.js';

export type { E164, PhoneFormat, PhoneParseError, PhoneParseResult } from './phone-core.js';

// Named imports, not the whole namespace, so a bundler keeps only what the API uses.
export const { parsePhone, isE164, formatPhone } = createPhoneApi({
  isSupportedCountry,
  ParseError,
  parsePhoneNumberWithError,
  validatePhoneNumberLength,
});
