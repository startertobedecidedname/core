// The DST suite required by ARCHITECTURE §5: no slot inside a spring-forward gap, no duplicate in a
// fall-back overlap, and the +05:45 / +12:45 / +13:45 offsets correct.
import { describe, expect, it } from 'vitest';

import {
  Temporal,
  parseOpeningHours,
  parseTimeZone,
  slotsForDate,
  wallClockKind,
  type TimeZoneId,
} from '../src/index.js';

function allDay(zone: string) {
  return parseOpeningHours({
    timeZone: zone,
    weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, opens: '00:00', closes: '24:00' })),
  });
}

function wallTimes(slots: readonly Temporal.Instant[], zone: TimeZoneId): string[] {
  return slots.map((slot) => slot.toZonedDateTimeISO(zone).toPlainDateTime().toString());
}

function expectSortedAndUnique(slots: readonly Temporal.Instant[], zone: TimeZoneId) {
  for (let i = 1; i < slots.length; i += 1) {
    const previous = slots[i - 1];
    const current = slots[i];
    if (previous === undefined || current === undefined) throw new Error('unreachable');
    expect(Temporal.Instant.compare(previous, current)).toBe(-1);
  }
  const labels = wallTimes(slots, zone);
  expect(new Set(labels).size).toBe(labels.length);
}

describe.each([
  // zone, gap day, wall times that do not exist, overlap day, wall times that happen twice
  ['America/New_York', '2026-03-08', ['02:00', '02:30'], '2026-11-01', ['01:00', '01:30']],
  ['Europe/London', '2026-03-29', ['01:00', '01:30'], '2026-10-25', ['01:00', '01:30']],
  ['Australia/Lord_Howe', '2026-10-04', ['02:00'], '2026-04-05', ['01:30']],
  // Chatham moves at 02:45 local: 02:45 to 03:45 is the gap and the overlap.
  ['Pacific/Chatham', '2026-09-27', ['03:00', '03:30'], '2026-04-05', ['03:00', '03:30']],
])('%s', (zoneName, gapDay, gapTimes, overlapDay, overlapTimes) => {
  const zone = parseTimeZone(zoneName);
  const hours = allDay(zoneName);

  it(`offers no slot inside the spring-forward gap on ${gapDay}`, () => {
    const slots = slotsForDate(hours, Temporal.PlainDate.from(gapDay), { stepMinutes: 30 });
    const offered = wallTimes(slots, zone);
    for (const time of gapTimes) {
      const wall = Temporal.PlainDateTime.from(`${gapDay}T${time}`);
      expect(wallClockKind(wall, zone)).toBe('gap');
      // The slot is not offered, and it was not moved forward onto another time either.
      expect(offered).not.toContain(wall.toString());
    }
    expect(slots).toHaveLength(48 - gapTimes.length);
    expectSortedAndUnique(slots, zone);
    for (const slot of slots) {
      expect(wallClockKind(slot.toZonedDateTimeISO(zone).toPlainDateTime(), zone)).not.toBe('gap');
    }
  });

  it(`offers each slot once in the fall-back overlap on ${overlapDay}`, () => {
    const slots = slotsForDate(hours, Temporal.PlainDate.from(overlapDay), { stepMinutes: 30 });
    for (const time of overlapTimes) {
      const wall = Temporal.PlainDateTime.from(`${overlapDay}T${time}`);
      expect(wallClockKind(wall, zone)).toBe('overlap');
      // Offered exactly once, at the earlier of the two instants.
      const matches = slots.filter((slot) =>
        slot.toZonedDateTimeISO(zone).toPlainDateTime().equals(wall),
      );
      expect(matches).toHaveLength(1);
      const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' }).toInstant();
      expect(matches[0]?.equals(earlier)).toBe(true);
    }
    expect(slots).toHaveLength(48);
    expectSortedAndUnique(slots, zone);
  });
});

describe('a gap time is dropped, never moved onto another time', () => {
  // With a step that does not divide the gap, moving a gap time by the gap's length would land it
  // off the grid (a 01:15 or 01:30 slot that the business never offered).
  it.each([
    [
      'America/New_York',
      '2026-03-08',
      '00:00',
      45,
      ['2026-03-08T00:00:00', '2026-03-08T00:45:00', '2026-03-08T01:30:00', '2026-03-08T03:00:00'],
    ],
    [
      'Australia/Lord_Howe',
      '2026-10-04',
      '01:00',
      20,
      [
        '2026-10-04T01:00:00',
        '2026-10-04T01:20:00',
        '2026-10-04T01:40:00',
        '2026-10-04T02:40:00',
        '2026-10-04T03:00:00',
      ],
    ],
  ])('%s on %s from %s with %d-minute slots', (zoneName, day, opens, step, expected) => {
    const zone = parseTimeZone(zoneName);
    const hours = parseOpeningHours({
      timeZone: zone,
      weekly: [{ day: 7, opens, closes: '03:01' }],
    });
    const slots = slotsForDate(hours, Temporal.PlainDate.from(day), {
      stepMinutes: step,
      durationMinutes: 1,
    });
    expect(wallTimes(slots, zone)).toEqual(expected);
  });
});

describe('fixed and fractional offsets', () => {
  it('Kathmandu slots are at +05:45', () => {
    const zone = parseTimeZone('Asia/Kathmandu');
    const hours = parseOpeningHours({
      timeZone: zone,
      weekly: [{ day: 3, opens: '09:00', closes: '10:00' }],
    });
    const slots = slotsForDate(hours, Temporal.PlainDate.from('2026-07-15'), { stepMinutes: 30 });
    expect(slots.map(String)).toEqual(['2026-07-15T03:15:00Z', '2026-07-15T03:45:00Z']);
    expect(slots[0]?.toZonedDateTimeISO(zone).offset).toBe('+05:45');
  });

  it.each([
    ['2026-01-14', '+13:45', ['2026-01-13T19:15:00Z', '2026-01-13T19:45:00Z']],
    ['2026-07-15', '+12:45', ['2026-07-14T20:15:00Z', '2026-07-14T20:45:00Z']],
  ])('Chatham slots on %s are at %s', (day, offset, expected) => {
    const zone = parseTimeZone('Pacific/Chatham');
    const hours = parseOpeningHours({
      timeZone: zone,
      weekly: [{ day: 3, opens: '09:00', closes: '10:00' }],
    });
    const slots = slotsForDate(hours, Temporal.PlainDate.from(day), { stepMinutes: 30 });
    expect(slots.map(String)).toEqual(expected);
    expect(slots[0]?.toZonedDateTimeISO(zone).offset).toBe(offset);
  });

  it('a zone with no DST (Nairobi) offers every slot of every day once', () => {
    const zone = parseTimeZone('Africa/Nairobi');
    const hours = allDay(zone);
    for (const day of ['2026-03-08', '2026-03-29', '2026-10-25', '2026-11-01']) {
      const slots = slotsForDate(hours, Temporal.PlainDate.from(day), { stepMinutes: 30 });
      expect(slots).toHaveLength(48);
      expectSortedAndUnique(slots, zone);
      expect(slots[0]?.toZonedDateTimeISO(zone).offset).toBe('+03:00');
    }
  });
});

describe('overnight hours across DST', () => {
  it('New York: Saturday 22:00 to Sunday 04:00 through the gap', () => {
    const zone = parseTimeZone('America/New_York');
    const hours = parseOpeningHours({
      timeZone: zone,
      weekly: [{ day: 6, opens: '22:00', closes: '04:00' }],
    });
    const slots = slotsForDate(hours, Temporal.PlainDate.from('2026-03-07'), {
      stepMinutes: 60,
      durationMinutes: 60,
    });
    expect(wallTimes(slots, zone)).toEqual([
      '2026-03-07T22:00:00',
      '2026-03-07T23:00:00',
      '2026-03-08T00:00:00',
      '2026-03-08T01:00:00',
      '2026-03-08T03:00:00',
    ]);
  });

  it('London: Saturday 22:00 to Sunday 03:00 through the overlap', () => {
    const zone = parseTimeZone('Europe/London');
    const hours = parseOpeningHours({
      timeZone: zone,
      weekly: [{ day: 6, opens: '22:00', closes: '03:00' }],
    });
    const slots = slotsForDate(hours, Temporal.PlainDate.from('2026-10-24'), {
      stepMinutes: 60,
      durationMinutes: 60,
    });
    expect(wallTimes(slots, zone)).toEqual([
      '2026-10-24T22:00:00',
      '2026-10-24T23:00:00',
      '2026-10-25T00:00:00',
      '2026-10-25T01:00:00',
      '2026-10-25T02:00:00',
    ]);
    expectSortedAndUnique(slots, zone);
  });
});
