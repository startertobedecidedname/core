import { Temporal } from './temporal.js';

declare const timeZoneBrand: unique symbol;

/**
 * A geographic IANA time zone name (e.g. `Europe/London`), validated and in its IANA letter case.
 * A geographic alias (`Asia/Calcutta`) is kept as given: no runtime source gives the IANA canonical
 * name (ICU reports the older CLDR spellings), and Temporal computes both spellings identically.
 * Compare zones with Temporal, not as strings.
 */
export type TimeZoneId = string & { readonly [timeZoneBrand]: true };

export class InvalidTimeZoneError extends RangeError {
  constructor(readonly input: unknown) {
    super(
      `Not an IANA time zone name: ${typeof input === 'string' ? JSON.stringify(input) : typeof input}`,
    );
    this.name = 'InvalidTimeZoneError';
  }
}

// A business zone is a geographic IANA name: Area/Location under one of the IANA areas. This
// refuses what Temporal would otherwise accept but a business must not use: offsets ("+05:45",
// "Z"), which have no DST rules and would be wrong for half the year; fixed-offset and legacy names
// ("UTC", "GMT", "Etc/GMT+5", "EST", "EST5EDT"); and backward-compatibility names ("US/Eastern").
const GEOGRAPHIC =
  /^(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)\//;

/**
 * Validates a geographic IANA time zone name and returns it in its IANA letter case.
 *
 * @throws {InvalidTimeZoneError}
 */
export function parseTimeZone(input: unknown): TimeZoneId {
  if (typeof input !== 'string' || input === '' || input.trim() !== input) {
    throw new InvalidTimeZoneError(input);
  }
  let id: string;
  try {
    // A fixed instant: the only purpose is to let Temporal resolve the name.
    id = Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(input).timeZoneId;
  } catch {
    throw new InvalidTimeZoneError(input);
  }
  if (!GEOGRAPHIC.test(id)) throw new InvalidTimeZoneError(input);
  return id as TimeZoneId;
}

export function isTimeZone(input: unknown): input is string {
  try {
    parseTimeZone(input);
    return true;
  } catch {
    return false;
  }
}
