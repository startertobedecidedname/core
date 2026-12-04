/**
 * How a division that does not come out even is rounded to an integer.
 * - `halfUp`: to the nearest; a tie goes away from zero (2.5 -> 3, -2.5 -> -3). The default.
 * - `halfDown`: to the nearest; a tie goes toward zero (2.5 -> 2, -2.5 -> -2).
 * - `halfEven`: to the nearest; a tie goes to the even neighbour (2.5 -> 2, 3.5 -> 4).
 * - `up`: away from zero. `down`: toward zero.
 * - `ceil`: toward +infinity. `floor`: toward -infinity.
 */
export type RoundingMode = 'halfUp' | 'halfDown' | 'halfEven' | 'up' | 'down' | 'ceil' | 'floor';

export const ROUNDING_MODES: readonly RoundingMode[] = Object.freeze([
  'halfUp',
  'halfDown',
  'halfEven',
  'up',
  'down',
  'ceil',
  'floor',
]);

/** `numerator / denominator`, rounded to an integer with `mode`. Exact: bigint only, no floats. */
export function divideAndRound(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (!ROUNDING_MODES.includes(mode)) {
    throw new RangeError(`Unknown rounding mode: ${mode as string}`);
  }
  if (denominator === 0n) {
    throw new RangeError('Division by zero');
  }
  let n = numerator;
  let d = denominator;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const quotient = n / d; // truncated toward zero
  const remainder = n % d; // has the sign of n
  if (remainder === 0n) return quotient;

  const away = quotient + (n < 0n ? -1n : 1n); // the neighbour away from zero
  const twiceRemainder = 2n * (remainder < 0n ? -remainder : remainder);

  switch (mode) {
    case 'up':
      return away;
    case 'down':
      return quotient;
    case 'ceil':
      return n > 0n ? away : quotient;
    case 'floor':
      return n < 0n ? away : quotient;
    case 'halfUp':
    case 'halfDown':
    case 'halfEven': {
      if (twiceRemainder > d) return away;
      if (twiceRemainder < d) return quotient;
      if (mode === 'halfUp') return away;
      if (mode === 'halfDown') return quotient;
      return quotient % 2n === 0n ? quotient : away;
    }
  }
}
