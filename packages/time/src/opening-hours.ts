import { Temporal } from './temporal.js';
import { parseTimeZone, type TimeZoneId } from './zone.js';
import { boundaryInstant, localDate } from './zoned.js';

// Opening hours are local wall-clock rules plus the business's IANA zone, never UTC offsets
// (ARCHITECTURE §5). The zone comes from the business record and is bound when the rules are
// parsed; the rules never carry a zone of their own. The rules:
// - A weekly rule is an ISO weekday (1 = Monday … 7 = Sunday) with `opens` and `closes` as 'HH:MM'.
//   A closing time at or before the opening time means the interval runs past midnight into the
//   next day; '24:00' closes at the end of the day. Opening equal to closing is refused.
// - A date exception replaces the intervals that *start* on that date: `closed: true`, or a list of
//   replacement intervals. An interval that started the day before and runs past midnight is
//   governed by the day it started on, so it still runs into an exceptionally closed date.
// - No two intervals overlap, including an overnight interval and the next day's intervals, whether
//   either comes from the weekly rules or from an exception.
// - Opening is inclusive and closing is exclusive.
// - A boundary inside a spring-forward gap moves to the first instant after the gap; a boundary in
//   a fall-back overlap takes the earlier instant.

export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface TimeIntervalInput {
  readonly opens: string;
  readonly closes: string;
}

export interface WeeklyRuleInput extends TimeIntervalInput {
  readonly day: number;
}

export type DateExceptionInput =
  | { readonly date: string; readonly closed: true }
  | { readonly date: string; readonly intervals: readonly TimeIntervalInput[] };

/** The rules as stored with a business. The zone is not part of them. */
export interface OpeningHoursRules {
  readonly weekly: readonly WeeklyRuleInput[];
  readonly exceptions?: readonly DateExceptionInput[];
}

/** An interval in minutes after the local midnight of the day it starts on. */
interface LocalInterval {
  readonly opensMinute: number;
  /** After `opensMinute`; above 1440 when the interval runs past midnight. */
  readonly closesMinute: number;
}

declare const openingHoursBrand: unique symbol;

/** Validated opening hours. Only {@link parseOpeningHours} creates one. */
export interface OpeningHours {
  readonly [openingHoursBrand]: true;
  readonly timeZone: TimeZoneId;
  readonly weekly: ReadonlyMap<Weekday, readonly LocalInterval[]>;
  /** Keyed by ISO date ('YYYY-MM-DD'). An empty list means closed. */
  readonly exceptions: ReadonlyMap<string, readonly LocalInterval[]>;
}

export type OpeningHoursErrorCode =
  | 'invalid_shape'
  | 'invalid_weekday'
  | 'invalid_time'
  | 'empty_interval'
  | 'overlapping_intervals'
  | 'invalid_date'
  | 'duplicate_exception'
  | 'invalid_exception';

export class OpeningHoursError extends Error {
  constructor(
    readonly code: OpeningHoursErrorCode,
    /** Where in the input, e.g. `weekly[2].opens`; empty for the whole input. */
    readonly path: string,
    message: string,
  ) {
    super(path === '' ? message : `${path}: ${message}`);
    this.name = 'OpeningHoursError';
  }
}

const MINUTES_PER_DAY = 1440;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseMinute(value: unknown, path: string, allowEndOfDay: boolean): number {
  if (allowEndOfDay && value === '24:00') return MINUTES_PER_DAY;
  const match = typeof value === 'string' ? TIME.exec(value) : null;
  if (match === null) {
    const expected = allowEndOfDay ? "'HH:MM' from 00:00 to 24:00" : "'HH:MM' from 00:00 to 23:59";
    throw new OpeningHoursError('invalid_time', path, `expected ${expected}`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function parseInterval(value: unknown, path: string): LocalInterval {
  if (!isRecord(value)) {
    throw new OpeningHoursError('invalid_shape', path, 'expected { opens, closes }');
  }
  const opensMinute = parseMinute(value.opens, `${path}.opens`, false);
  const closes = parseMinute(value.closes, `${path}.closes`, true);
  if (closes === opensMinute) {
    throw new OpeningHoursError('empty_interval', path, 'opens and closes at the same time');
  }
  // Closing at or before the opening time means the next day ('00:00' is the same as '24:00').
  const closesMinute = closes < opensMinute ? closes + MINUTES_PER_DAY : closes;
  return { opensMinute, closesMinute };
}

function overlaps(a: LocalInterval, b: LocalInterval, shift: number): boolean {
  return a.opensMinute < b.closesMinute + shift && b.opensMinute + shift < a.closesMinute;
}

function parseDate(value: unknown, path: string): string {
  if (typeof value === 'string' && DATE.test(value)) {
    try {
      return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
    } catch {
      // Falls through to the error below.
    }
  }
  throw new OpeningHoursError('invalid_date', path, "expected a real date as 'YYYY-MM-DD'");
}

function parseWeekly(value: unknown): Map<Weekday, LocalInterval[]> {
  if (!Array.isArray(value)) {
    throw new OpeningHoursError('invalid_shape', 'weekly', 'expected an array of weekly rules');
  }
  const weekly = new Map<Weekday, LocalInterval[]>();
  // The same intervals placed on one week (minutes after Monday 00:00), to find overlaps, including
  // an interval that runs past midnight into the next day and from Sunday into Monday.
  const placed: LocalInterval[] = [];
  value.forEach((rule: unknown, index) => {
    const path = `weekly[${String(index)}]`;
    if (!isRecord(rule)) {
      throw new OpeningHoursError('invalid_shape', path, 'expected { day, opens, closes }');
    }
    const day = rule.day;
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > 7) {
      throw new OpeningHoursError(
        'invalid_weekday',
        `${path}.day`,
        'expected an ISO weekday from 1 (Monday) to 7 (Sunday)',
      );
    }
    const interval = parseInterval(rule, path);
    const offset = (day - 1) * MINUTES_PER_DAY;
    const onWeek = {
      opensMinute: offset + interval.opensMinute,
      closesMinute: offset + interval.closesMinute,
    };
    for (const other of placed) {
      if (
        [-MINUTES_PER_WEEK, 0, MINUTES_PER_WEEK].some((shift) => overlaps(onWeek, other, shift))
      ) {
        throw new OpeningHoursError('overlapping_intervals', path, 'overlaps another interval');
      }
    }
    placed.push(onWeek);
    const list = weekly.get(day as Weekday) ?? [];
    list.push(interval);
    weekly.set(day as Weekday, list);
  });
  return weekly;
}

interface ParsedException {
  readonly date: string;
  readonly path: string;
  readonly intervals: readonly LocalInterval[];
}

function parseExceptions(value: unknown): ParsedException[] {
  const parsedExceptions: ParsedException[] = [];
  const exceptions = new Set<string>();
  if (value === undefined) return parsedExceptions;
  if (!Array.isArray(value)) {
    throw new OpeningHoursError('invalid_shape', 'exceptions', 'expected an array of exceptions');
  }
  value.forEach((exception: unknown, index) => {
    const path = `exceptions[${String(index)}]`;
    if (!isRecord(exception)) {
      throw new OpeningHoursError('invalid_shape', path, 'expected { date, closed | intervals }');
    }
    const date = parseDate(exception.date, `${path}.date`);
    if (exceptions.has(date)) {
      throw new OpeningHoursError('duplicate_exception', `${path}.date`, 'date listed twice');
    }
    const { closed, intervals } = exception;
    exceptions.add(date);
    if (closed === true && intervals === undefined) {
      parsedExceptions.push({ date, path, intervals: [] });
      return;
    }
    if (closed !== undefined || !Array.isArray(intervals) || intervals.length === 0) {
      throw new OpeningHoursError(
        'invalid_exception',
        path,
        'expected either closed: true or a non-empty list of intervals',
      );
    }
    const parsed: LocalInterval[] = [];
    intervals.forEach((raw: unknown, i) => {
      const intervalPath = `${path}.intervals[${String(i)}]`;
      const interval = parseInterval(raw, intervalPath);
      if (parsed.some((other) => overlaps(interval, other, 0))) {
        throw new OpeningHoursError(
          'overlapping_intervals',
          intervalPath,
          'overlaps another interval',
        );
      }
      parsed.push(interval);
    });
    parsedExceptions.push({ date, path, intervals: parsed });
  });
  return parsedExceptions;
}

/** The part of an overnight interval that runs into the next day, from that day's midnight. */
function spill(interval: LocalInterval): LocalInterval | undefined {
  if (interval.closesMinute <= MINUTES_PER_DAY) return undefined;
  return { opensMinute: 0, closesMinute: interval.closesMinute - MINUTES_PER_DAY };
}

/**
 * Refuses an exception interval that overlaps the previous day's overnight spill, or whose own
 * spill overlaps the next day's intervals (weekly or exception). The weekly rules are checked
 * against each other in {@link parseWeekly}.
 */
function checkExceptionNeighbours(
  weekly: ReadonlyMap<Weekday, readonly LocalInterval[]>,
  exceptions: readonly ParsedException[],
): void {
  const byDate = new Map(exceptions.map((exception) => [exception.date, exception.intervals]));
  const on = (date: Temporal.PlainDate) =>
    byDate.get(date.toString()) ?? weekly.get(date.dayOfWeek as Weekday) ?? [];
  for (const exception of exceptions) {
    const date = Temporal.PlainDate.from(exception.date);
    const previousSpills = on(date.subtract({ days: 1 })).flatMap((p) => spill(p) ?? []);
    const next = on(date.add({ days: 1 }));
    exception.intervals.forEach((interval, j) => {
      const own = spill(interval);
      if (
        previousSpills.some((other) => overlaps(interval, other, 0)) ||
        (own !== undefined && next.some((other) => overlaps(own, other, 0)))
      ) {
        throw new OpeningHoursError(
          'overlapping_intervals',
          `${exception.path}.intervals[${String(j)}]`,
          'overlaps an overnight interval or the next day',
        );
      }
    });
  }
}

/**
 * Validates opening-hours rules (as stored with a business) and binds them to the business's zone.
 * A `timeZone` field inside the rules is ignored: the business record owns the zone.
 *
 * @throws {OpeningHoursError} with a `code` and the `path` of the first problem in the rules.
 * @throws {InvalidTimeZoneError} if `timeZone` is not a geographic IANA name (checked again here
 *   because the brand is only a compile-time promise).
 */
export function parseOpeningHours(rules: unknown, timeZone: TimeZoneId): OpeningHours {
  const zone = parseTimeZone(timeZone);
  if (!isRecord(rules)) {
    throw new OpeningHoursError('invalid_shape', '', 'expected { weekly, exceptions? }');
  }
  const weekly = parseWeekly(rules.weekly);
  const parsedExceptions = parseExceptions(rules.exceptions);
  checkExceptionNeighbours(weekly, parsedExceptions);
  const exceptions = new Map(parsedExceptions.map((e) => [e.date, e.intervals]));
  return { timeZone: zone, weekly, exceptions } as unknown as OpeningHours;
}

interface ResolvedInterval {
  readonly opensMinute: number;
  readonly closesMinute: number;
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** The intervals that start on a local date, resolved to instants. `date` is an ISO date. */
function intervalsStartingOn(hours: OpeningHours, date: Temporal.PlainDate): ResolvedInterval[] {
  const local =
    hours.exceptions.get(date.toString()) ?? hours.weekly.get(date.dayOfWeek as Weekday) ?? [];
  const midnight = date.toPlainDateTime();
  return local.map((interval) => ({
    ...interval,
    start: boundaryInstant(midnight.add({ minutes: interval.opensMinute }), hours.timeZone),
    end: boundaryInstant(midnight.add({ minutes: interval.closesMinute }), hours.timeZone),
  }));
}

/** Whether the business is open at an instant. */
export function isOpenAt(hours: OpeningHours, instant: Temporal.Instant): boolean {
  const today = localDate(instant, hours.timeZone);
  // An interval ends before the second midnight after its date, so an interval that started two
  // or more days ago cannot contain the instant; one that started yesterday can (overnight). One
  // that starts tomorrow can too, where a fall-back moved the local date backwards (e.g. 00:01 back
  // to 23:01 the day before): an instant in the repeated hour carries the earlier date.
  for (const date of [today.subtract({ days: 1 }), today, today.add({ days: 1 })]) {
    for (const { start, end } of intervalsStartingOn(hours, date)) {
      if (
        Temporal.Instant.compare(start, instant) <= 0 &&
        Temporal.Instant.compare(instant, end) < 0
      ) {
        return true;
      }
    }
  }
  return false;
}

export interface SlotOptions {
  /**
   * Minutes between slot starts on the wall clock. Slots sit on multiples of the step counted from
   * local midnight, so the step must divide the day (1440): 5, 10, 15, 20, 30, 45, 60, 90, 120…
   */
  readonly stepMinutes: number;
  /** How long a slot lasts, in exact minutes. Defaults to `stepMinutes`. */
  readonly durationMinutes?: number;
}

/**
 * The slot start instants for the intervals that start on a local date, sorted. They are unique:
 * the intervals of one date never overlap, so every slot has a different wall time, and an instant
 * has only one wall time.
 *
 * Slots sit on the wall-clock grid of multiples of `stepMinutes` counted from local midnight in the
 * business zone (product-lead ruling, 2026-12-03): 15-minute slots start at :00, :15, :30 and :45,
 * so an opening at 09:10 gives 09:15, 09:30… The step must divide 1440, so the grid is the same
 * every day, including after midnight in an overnight interval. A grid time inside a spring-forward
 * gap is not offered (it is not moved onto another time). A grid time inside a fall-back overlap is
 * offered once, at the earlier instant. A slot is offered only if it ends, in exact time, no later
 * than its interval closes.
 */
export function slotsForDate(
  hours: OpeningHours,
  date: Temporal.PlainDate,
  options: SlotOptions,
): Temporal.Instant[] {
  const { stepMinutes, durationMinutes = stepMinutes } = options;
  if (
    !Number.isInteger(stepMinutes) ||
    stepMinutes < 1 ||
    stepMinutes > MINUTES_PER_DAY ||
    MINUTES_PER_DAY % stepMinutes !== 0
  ) {
    throw new RangeError(
      `stepMinutes must be an integer that divides 1440 (the grid is aligned to local midnight), got ${String(stepMinutes)}`,
    );
  }
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1) {
    throw new RangeError(
      `durationMinutes must be a positive integer, got ${String(durationMinutes)}`,
    );
  }

  const zone = hours.timeZone;
  // Exceptions are keyed by ISO date: a date in another calendar would otherwise miss them.
  const day = date.withCalendar('iso8601');
  const midnight = day.toPlainDateTime();
  const slots: Temporal.Instant[] = [];
  for (const interval of intervalsStartingOn(hours, day)) {
    // The first grid time at or after the opening time.
    const first = Math.ceil(interval.opensMinute / stepMinutes) * stepMinutes;
    for (let minute = first; minute < interval.closesMinute; minute += stepMinutes) {
      const wall = midnight.add({ minutes: minute });
      const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' });
      // In a gap no instant shows this wall time: the slot does not exist, so it is not offered.
      if (!earlier.toPlainDateTime().equals(wall)) continue;
      // The wall time is at or after the opening time, so the slot never starts before the interval.
      const start = earlier.toInstant();
      if (Temporal.Instant.compare(start.add({ minutes: durationMinutes }), interval.end) > 0)
        continue;
      slots.push(start);
    }
  }
  // Intervals come in rule order, not time order.
  return slots.sort((a, b) => Temporal.Instant.compare(a, b));
}
