import type { Temporal } from './temporal.js';

/**
 * The source of "now" (ARCHITECTURE §5). Domain code asks an injected Clock; it never reads the
 * system time itself. The implementations are subpath exports, so the package root cannot hand
 * domain code a clock: `@platform/time/system` (app entrypoints only) and `@platform/time/testing`.
 */
export interface Clock {
  now(): Temporal.Instant;
}
