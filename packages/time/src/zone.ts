import { Temporal } from './temporal.js';

declare const timeZoneBrand: unique symbol;

/**
 * A geographic IANA time zone name (e.g. `Europe/London`), validated and in its IANA letter case.
 * A geographic alias (`Asia/Calcutta`) is kept as given: no runtime source gives the IANA canonical
 * name (ICU reports the older CLDR spellings), and Temporal computes both spellings identically.
 * Compare zones with Temporal, not as strings.
 */
export type TimeZoneId = string & { readonly [timeZoneBrand]: true };

/** The input is not a geographic IANA zone name. The input is not echoed (it may be anything). */
export class InvalidTimeZoneError extends RangeError {
  readonly code = 'invalid_time_zone';

  constructor() {
    super('Not a geographic IANA time zone name');
    this.name = 'InvalidTimeZoneError';
  }
}

// A business zone is a geographic IANA name: Area/Location under one of the IANA areas. This
// refuses what Temporal would otherwise accept but a business must not use: offsets ("+05:45",
// "Z"), which have no DST rules and would be wrong for half the year; fixed-offset and legacy names
// ("UTC", "GMT", "Etc/GMT+5", "EST", "EST5EDT"); and backward-compatibility names ("US/Eastern").
// A plain identifier: Temporal would also take the zone out of a date-time string
// ("2026-01-01T00:00[Europe/London]"), which is not a zone name. IANA names are short (under 40).
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+$/;
const MAX_LENGTH = 64;
const GEOGRAPHIC =
  /^(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)\//;

/**
 * Validates a geographic IANA time zone name and returns it in its IANA letter case.
 *
 * @throws {InvalidTimeZoneError}
 */
export function parseTimeZone(input: unknown): TimeZoneId {
  if (typeof input !== 'string' || input.length > MAX_LENGTH || !IDENTIFIER.test(input)) {
    throw new InvalidTimeZoneError();
  }
  let id: string;
  try {
    // A fixed instant: the only purpose is to let Temporal resolve the name.
    id = Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(input).timeZoneId;
  } catch {
    throw new InvalidTimeZoneError();
  }
  if (!GEOGRAPHIC.test(id)) throw new InvalidTimeZoneError();
  return id as TimeZoneId;
}

/**
 * Whether `input` is a valid business zone. It narrows to `string`, not `TimeZoneId`: the input may
 * differ in letter case from the IANA spelling, so store the value {@link parseTimeZone} returns.
 */
export function isTimeZone(input: unknown): input is string {
  try {
    parseTimeZone(input);
    return true;
  } catch {
    return false;
  }
}
