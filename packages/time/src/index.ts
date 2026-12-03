// Clock, zoned date-times, opening hours and slot math (ARCHITECTURE §5).
export { Temporal } from './temporal.js';
// The clock implementations are subpath exports: @platform/time/system and @platform/time/testing.
export type { Clock } from './clock.js';
export { InvalidTimeZoneError, isTimeZone, parseTimeZone, type TimeZoneId } from './zone.js';
export {
  addLocalDays,
  boundaryInstant,
  dayRange,
  localDate,
  localDateTime,
  startOfDay,
  toInstant,
  wallClockKind,
  type InstantRange,
  type WallClockKind,
} from './zoned.js';
export {
  OpeningHoursError,
  isOpenAt,
  parseOpeningHours,
  slotsForDate,
  type DateExceptionInput,
  type OpeningHours,
  type OpeningHoursErrorCode,
  type OpeningHoursRules,
  type SlotOptions,
  type TimeIntervalInput,
  type Weekday,
  type WeeklyRuleInput,
} from './opening-hours.js';
