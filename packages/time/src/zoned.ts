import type { Temporal } from './temporal.js';
import type { TimeZoneId } from './zone.js';

/**
 * How a local wall-clock time maps to instants in a zone:
 * - `unique`: exactly one instant;
 * - `gap`: none, the clocks jumped over it (spring forward);
 * - `overlap`: two, the clocks went back over it (fall back).
 */
export type WallClockKind = 'unique' | 'gap' | 'overlap';

export function wallClockKind(wall: Temporal.PlainDateTime, zone: TimeZoneId): WallClockKind {
  const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' });
  const later = wall.toZonedDateTime(zone, { disambiguation: 'later' });
  if (earlier.epochNanoseconds === later.epochNanoseconds) return 'unique';
  // In an overlap both candidates show the requested wall time; in a gap neither does.
  return earlier.toPlainDateTime().equals(wall) ? 'overlap' : 'gap';
}

/**
 * Converts a local wall-clock time to an instant with `disambiguation: 'compatible'`
 * (ARCHITECTURE §5): a time in a spring-forward gap moves forward by the length of the gap, and a
 * time in a fall-back overlap takes the earlier instant.
 */
export function toInstant(wall: Temporal.PlainDateTime, zone: TimeZoneId): Temporal.Instant {
  return wall.toZonedDateTime(zone, { disambiguation: 'compatible' }).toInstant();
}

/**
 * The instant where a boundary (an opening or closing time) falls. Like {@link toInstant}, except
 * that a time inside a gap becomes the first instant after the gap: a rule "open from 02:30" on a
 * night that jumps from 02:00 to 03:00 opens at 03:00, not at 03:30.
 */
export function boundaryInstant(wall: Temporal.PlainDateTime, zone: TimeZoneId): Temporal.Instant {
  const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' });
  if (earlier.toPlainDateTime().equals(wall)) return earlier.toInstant();
  // A gap: `earlier` lies before the transition, so the next transition is the gap's end.
  const transition = earlier.getTimeZoneTransition('next');
  if (transition === null) return toInstant(wall, zone);
  return transition.toInstant();
}

/** The business-local calendar date of an instant ("today" for the business). */
export function localDate(instant: Temporal.Instant, zone: TimeZoneId): Temporal.PlainDate {
  return instant.toZonedDateTimeISO(zone).toPlainDate();
}

/** The local wall-clock date and time of an instant. */
export function localDateTime(instant: Temporal.Instant, zone: TimeZoneId): Temporal.PlainDateTime {
  return instant.toZonedDateTimeISO(zone).toPlainDateTime();
}

/**
 * The first instant of a local date. Usually 00:00, but later where midnight falls in a gap.
 */
export function startOfDay(date: Temporal.PlainDate, zone: TimeZoneId): Temporal.Instant {
  return date.toZonedDateTime({ timeZone: zone }).startOfDay().toInstant();
}

/** A half-open range of instants: `start` is included, `end` is not. */
export interface InstantRange {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/**
 * The instants of a local date, `[start of the day, start of the next day)`. A day is 23, 24 or
 * 25 hours long, or 23.5 / 24.5 in zones with a 30-minute DST shift.
 */
export function dayRange(date: Temporal.PlainDate, zone: TimeZoneId): InstantRange {
  return { start: startOfDay(date, zone), end: startOfDay(date.add({ days: 1 }), zone) };
}

/**
 * Adds local calendar days, keeping the wall-clock time ("same time tomorrow"). Across a DST change
 * this is 23 or 25 hours of exact time; for exact durations use `Instant.add`. A wall time that
 * lands in a gap moves forward (`compatible`).
 */
export function addLocalDays(
  instant: Temporal.Instant,
  days: number,
  zone: TimeZoneId,
): Temporal.Instant {
  if (!Number.isSafeInteger(days))
    throw new RangeError(`days must be an integer, got ${String(days)}`);
  return instant.toZonedDateTimeISO(zone).add({ days }).toInstant();
}
