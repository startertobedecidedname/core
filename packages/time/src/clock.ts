import { Temporal } from './temporal.js';

/**
 * The source of "now" (ARCHITECTURE §5). Domain code asks a Clock; it never reads the system time
 * itself, so tests can pin time with {@link fixedClock} or {@link createManualClock}.
 */
export interface Clock {
  now(): Temporal.Instant;
}

/** The real clock. Wire it at the composition root (app boot), never inside domain code. */
export const systemClock: Clock = {
  now: () => Temporal.Now.instant(),
};

/** A clock that always returns `instant`. */
export function fixedClock(instant: Temporal.Instant): Clock {
  return { now: () => instant };
}

/** A test clock that moves only when told to. */
export interface ManualClock extends Clock {
  /** Moves the clock forward (or back, with a negative duration) by exact time. */
  advance(duration: Temporal.DurationLike): void;
  set(instant: Temporal.Instant): void;
}

export function createManualClock(start: Temporal.Instant): ManualClock {
  let current = start;
  return {
    now: () => current,
    // Instant.add refuses calendar units (days and larger), whose length depends on a zone.
    advance: (duration) => {
      current = current.add(duration);
    },
    set: (instant) => {
      current = instant;
    },
  };
}
