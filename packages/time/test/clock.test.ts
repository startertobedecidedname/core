import { describe, expect, it } from 'vitest';

import { Temporal, createManualClock, fixedClock, systemClock } from '../src/index.js';

const T0 = Temporal.Instant.from('2026-03-08T06:59:00Z');

describe('Clock', () => {
  it('a fixed clock always returns the same instant', () => {
    const clock = fixedClock(T0);
    expect(clock.now().equals(T0)).toBe(true);
    expect(clock.now().equals(T0)).toBe(true);
  });

  it('a manual clock moves only when told to', () => {
    const clock = createManualClock(T0);
    expect(clock.now().equals(T0)).toBe(true);

    clock.advance({ minutes: 2 });
    expect(clock.now().toString()).toBe('2026-03-08T07:01:00Z');

    clock.set(Temporal.Instant.from('2030-01-01T00:00:00Z'));
    expect(clock.now().toString()).toBe('2030-01-01T00:00:00Z');
  });

  it('a manual clock refuses to advance by a calendar unit (days depend on a zone)', () => {
    const clock = createManualClock(T0);
    expect(() => {
      clock.advance({ days: 1 });
    }).toThrow(RangeError);
  });

  it('the system clock returns a Temporal.Instant', () => {
    expect(systemClock.now()).toBeInstanceOf(Temporal.Instant);
  });
});
