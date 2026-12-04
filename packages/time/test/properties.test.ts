// Property tests for slot generation and opening hours over the DST zones of ARCHITECTURE §5.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  Temporal,
  dayRange,
  isOpenAt,
  localDate,
  parseOpeningHours,
  parseTimeZone,
  slotsForDate,
  type OpeningHoursRules,
} from '../src/index.js';

const hoursIn = (zone: string, rules: OpeningHoursRules) =>
  parseOpeningHours(rules, parseTimeZone(zone));

const ZONES = [
  'America/New_York',
  'Europe/London',
  'Australia/Lord_Howe',
  'Asia/Kathmandu',
  'Pacific/Chatham',
  'Africa/Nairobi',
  'America/Santiago',
].map((zone) => parseTimeZone(zone));

const zoneArb = fc.constantFrom(...ZONES);

/** A random date in 2020–2035, or one of the zone's DST transition dates in that year. */
const dateArb = (zone: (typeof ZONES)[number]) =>
  fc
    .tuple(fc.integer({ min: 2020, max: 2035 }), fc.integer({ min: 0, max: 365 }), fc.boolean())
    .map(([year, dayOfYear, onTransition]) => {
      const first = Temporal.PlainDate.from({ year, month: 1, day: 1 });
      const plain = first.add({ days: Math.min(dayOfYear, first.daysInYear - 1) });
      if (!onTransition) return plain;
      const transition = first.toZonedDateTime({ timeZone: zone }).getTimeZoneTransition('next');
      if (transition === null) return plain;
      // Alternate between the first and second transition of the year.
      const second = dayOfYear % 2 === 1 ? transition.getTimeZoneTransition('next') : null;
      return (second ?? transition).toPlainDate();
    });

/**
 * The same interval on every day: opens at `opensMinute` (any minute, so most openings are off the
 * slot grid), lasts `lengthMinutes` (< 24 h).
 */
const hoursArb = fc.record({
  opensMinute: fc.integer({ min: 0, max: 1439 }),
  lengthMinutes: fc.integer({ min: 1, max: 1439 }),
});

// Steps that divide 1440, including some that do not divide 60.
const optionsArb = fc
  .tuple(fc.constantFrom(5, 10, 15, 20, 30, 45, 60, 90), fc.integer({ min: 1, max: 4 }))
  .map(([stepMinutes, multiple]) => ({ stepMinutes, durationMinutes: stepMinutes * multiple }));

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

describe('slot properties', () => {
  it('slots are sorted, unique, on the midnight-aligned grid, and inside opening hours', () => {
    fc.assert(
      fc.property(
        zoneArb.chain((zone) => fc.tuple(fc.constant(zone), dateArb(zone))),
        hoursArb,
        optionsArb,
        ([zone, date], { opensMinute, lengthMinutes }, options) => {
          const closesMinute = (opensMinute + lengthMinutes) % 1440;
          const hours = hoursIn(zone, {
            weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
              day,
              opens: hhmm(opensMinute),
              closes: closesMinute === 0 ? '24:00' : hhmm(closesMinute),
            })),
          });
          const slots = slotsForDate(hours, date, options);
          const midnight = date.toPlainDateTime();

          const labels = new Set<string>();
          let previous: Temporal.Instant | undefined;
          for (const slot of slots) {
            if (previous !== undefined) {
              expect(Temporal.Instant.compare(previous, slot)).toBe(-1);
            }
            previous = slot;

            const wall = slot.toZonedDateTimeISO(zone).toPlainDateTime();
            expect(labels.has(wall.toString())).toBe(false);
            labels.add(wall.toString());
            // The slot lies on the wall-clock grid counted from local midnight (product-lead
            // ruling, 2026-12-03), inside the interval's wall-clock span. A gap time moved forward
            // would land off the grid whenever the step does not divide the gap.
            const minute = midnight.until(wall, { largestUnit: 'minutes' }).minutes;
            expect(minute % options.stepMinutes).toBe(0);
            expect(minute).toBeGreaterThanOrEqual(opensMinute);
            expect(minute).toBeLessThan(opensMinute + lengthMinutes);

            expect(isOpenAt(hours, slot)).toBe(true);
            const lastMoment = slot.add({ minutes: options.durationMinutes }).subtract({
              nanoseconds: 1,
            });
            expect(isOpenAt(hours, lastMoment)).toBe(true);
          }
        },
      ),
      { numRuns: 150 },
    );
  }, 60_000);

  it('in a zone without transitions every aligned grid time that fits is offered', () => {
    fc.assert(
      fc.property(hoursArb, optionsArb, fc.integer({ min: 0, max: 3000 }), (h, options, n) => {
        const zone = parseTimeZone('Asia/Kathmandu');
        const date = Temporal.PlainDate.from('2026-01-01').add({ days: n });
        const closesMinute = (h.opensMinute + h.lengthMinutes) % 1440;
        const hours = hoursIn(zone, {
          weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
            day,
            opens: hhmm(h.opensMinute),
            closes: closesMinute === 0 ? '24:00' : hhmm(closesMinute),
          })),
        });
        // Grid times are the multiples of the step from local midnight.
        const step = options.stepMinutes;
        const first = Math.ceil(h.opensMinute / step) * step;
        const lastStart = h.opensMinute + h.lengthMinutes - options.durationMinutes;
        const expected = lastStart >= first ? Math.floor((lastStart - first) / step) + 1 : 0;
        expect(slotsForDate(hours, date, options)).toHaveLength(expected);
      }),
      { numRuns: 200 },
    );
  });
});

describe('day properties', () => {
  it('every instant lies inside the day range of its own local date', () => {
    fc.assert(
      fc.property(
        zoneArb,
        fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2036, 0, 1) }),
        (zone, epochMs) => {
          const instant = Temporal.Instant.fromEpochMilliseconds(epochMs);
          const range = dayRange(localDate(instant, zone), zone);
          expect(Temporal.Instant.compare(range.start, instant)).toBeLessThanOrEqual(0);
          expect(Temporal.Instant.compare(instant, range.end)).toBe(-1);
        },
      ),
      { numRuns: 500 },
    );
  });
});
