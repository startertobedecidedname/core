import { Temporal } from './temporal.js';

declare const timeZoneBrand: unique symbol;

/** An IANA time zone name, validated and in its IANA spelling (e.g. `Europe/London`). */
export type TimeZoneId = string & { readonly [timeZoneBrand]: true };

export class InvalidTimeZoneError extends RangeError {
  constructor(readonly input: unknown) {
    super(
      `Not an IANA time zone name: ${typeof input === 'string' ? JSON.stringify(input) : typeof input}`,
    );
    this.name = 'InvalidTimeZoneError';
  }
}

// An offset such as "+05:45", "-0300" or "Z". Temporal accepts these as zones, but a business zone
// must be a name: an offset has no DST rules and would silently be wrong for half the year.
const OFFSET = /^[+\-\u2212]|^z$/i;

/**
 * Validates an IANA time zone name and returns it in its IANA spelling. Fixed offsets are refused.
 *
 * @throws {InvalidTimeZoneError}
 */
export function parseTimeZone(input: unknown): TimeZoneId {
  if (typeof input !== 'string' || input === '' || input.trim() !== input || OFFSET.test(input)) {
    throw new InvalidTimeZoneError(input);
  }
  let id: string;
  try {
    // A fixed instant: the only purpose is to let Temporal resolve the name.
    id = Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(input).timeZoneId;
  } catch {
    throw new InvalidTimeZoneError(input);
  }
  if (OFFSET.test(id)) throw new InvalidTimeZoneError(input);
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
