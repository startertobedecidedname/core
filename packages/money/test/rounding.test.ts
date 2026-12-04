import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ROUNDING_MODES, divideAndRound, type RoundingMode } from '../src/index.js';

// Each row: numerator, denominator, then the expected result per mode.
// halfUp = half away from zero, halfDown = half toward zero, halfEven = half to even,
// up = away from zero, down = toward zero, ceil = toward +infinity, floor = toward -infinity.
type Row = [bigint, bigint, Record<RoundingMode, bigint>];
const r = (
  halfUp: number,
  halfDown: number,
  halfEven: number,
  up: number,
  down: number,
  ceil: number,
  floor: number,
): Record<RoundingMode, bigint> => ({
  halfUp: BigInt(halfUp),
  halfDown: BigInt(halfDown),
  halfEven: BigInt(halfEven),
  up: BigInt(up),
  down: BigInt(down),
  ceil: BigInt(ceil),
  floor: BigInt(floor),
});

const ROWS: Row[] = [
  // Exact quotients never round.
  [10n, 5n, r(2, 2, 2, 2, 2, 2, 2)],
  [-10n, 5n, r(-2, -2, -2, -2, -2, -2, -2)],
  [0n, 7n, r(0, 0, 0, 0, 0, 0, 0)],
  // The 0.5 boundary, both parities and both signs.
  [5n, 10n, r(1, 0, 0, 1, 0, 1, 0)], //  0.5
  [15n, 10n, r(2, 1, 2, 2, 1, 2, 1)], //  1.5
  [25n, 10n, r(3, 2, 2, 3, 2, 3, 2)], //  2.5
  [-5n, 10n, r(-1, 0, 0, -1, 0, 0, -1)], // -0.5
  [-15n, 10n, r(-2, -1, -2, -2, -1, -1, -2)], // -1.5
  [-25n, 10n, r(-3, -2, -2, -3, -2, -2, -3)], // -2.5
  // Just either side of the half.
  [4999n, 10000n, r(0, 0, 0, 1, 0, 1, 0)], //  0.4999
  [5001n, 10000n, r(1, 1, 1, 1, 0, 1, 0)], //  0.5001
  [-4999n, 10000n, r(0, 0, 0, -1, 0, 0, -1)], // -0.4999
  [-5001n, 10000n, r(-1, -1, -1, -1, 0, 0, -1)], // -0.5001
  // A negative denominator behaves like a negated numerator.
  [5n, -10n, r(-1, 0, 0, -1, 0, 0, -1)],
  [-25n, -10n, r(3, 2, 2, 3, 2, 3, 2)],
  // Thirds.
  [1n, 3n, r(0, 0, 0, 1, 0, 1, 0)],
  [2n, 3n, r(1, 1, 1, 1, 0, 1, 0)],
  [-2n, 3n, r(-1, -1, -1, -1, 0, 0, -1)],
];

describe('divideAndRound', () => {
  it('exports exactly the seven rounding modes', () => {
    expect([...ROUNDING_MODES].sort()).toEqual(
      ['ceil', 'down', 'floor', 'halfDown', 'halfEven', 'halfUp', 'up'].sort(),
    );
  });

  for (const [numerator, denominator, expected] of ROWS) {
    for (const mode of ROUNDING_MODES) {
      it(`${String(numerator)} / ${String(denominator)} rounds ${mode} to ${String(expected[mode])}`, () => {
        expect(divideAndRound(numerator, denominator, mode)).toBe(expected[mode]);
      });
    }
  }

  it('refuses a zero denominator', () => {
    expect(() => divideAndRound(1n, 0n, 'halfUp')).toThrow(RangeError);
  });

  it('refuses an unknown rounding mode', () => {
    expect(() => divideAndRound(1n, 2n, 'bankers' as RoundingMode)).toThrow(RangeError);
  });

  const big = fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n });
  const nonZero = fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }).filter((d) => d !== 0n);
  const mode = fc.constantFrom(...ROUNDING_MODES);

  it('always lands on one of the two integers around the exact quotient', () => {
    fc.assert(
      fc.property(big, nonZero, mode, (n, d, m) => {
        const q = divideAndRound(n, d, m);
        // floor(n/d) <= q <= floor(n/d) + 1, checked without division: d*q is within |d| of n.
        const diff = n - q * d; // remainder for this choice of q
        const abs = (x: bigint) => (x < 0n ? -x : x);
        expect(abs(diff) < abs(d)).toBe(true);
      }),
    );
  });

  it('half modes pick the nearest integer whenever the remainder is not exactly half', () => {
    fc.assert(
      fc.property(
        big,
        nonZero,
        fc.constantFrom<RoundingMode>('halfUp', 'halfDown', 'halfEven'),
        (n, d, m) => {
          const q = divideAndRound(n, d, m);
          const abs = (x: bigint) => (x < 0n ? -x : x);
          const twiceDistance = abs(2n * (n - q * d));
          expect(twiceDistance <= abs(d)).toBe(true);
        },
      ),
    );
  });

  it('floor <= down/up/half* <= ceil, and ceil - floor is 0 or 1', () => {
    fc.assert(
      fc.property(big, nonZero, (n, d) => {
        const floor = divideAndRound(n, d, 'floor');
        const ceil = divideAndRound(n, d, 'ceil');
        expect(ceil - floor === 0n || ceil - floor === 1n).toBe(true);
        for (const m of ROUNDING_MODES) {
          const q = divideAndRound(n, d, m);
          expect(q >= floor && q <= ceil).toBe(true);
        }
      }),
    );
  });

  it('is symmetric around zero for the sign-symmetric modes', () => {
    fc.assert(
      fc.property(
        big,
        nonZero,
        fc.constantFrom<RoundingMode>('halfUp', 'halfDown', 'halfEven', 'up', 'down'),
        (n, d, m) => {
          expect(divideAndRound(-n, d, m)).toBe(-divideAndRound(n, d, m));
        },
      ),
    );
  });
});
