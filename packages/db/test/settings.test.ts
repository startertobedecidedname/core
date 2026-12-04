// Setting definitions and the registry (ROADMAP P0-20): every value is checked by its setting's
// type, and a registry that could not be sound fails at import. No database.
import { describe, expect, it } from 'vitest';
import {
  checkValue,
  defineSetting,
  fits,
  registryProblems,
  settingCode,
  SettingValueError,
  type SettingDefinition,
  type SettingRule,
} from '../src/settings/definitions.js';
import { SETTING_RULES, SETTINGS } from '../src/settings/registry.js';

const integer = (over: Partial<SettingDefinition> = {}) =>
  ({
    type: 'integer',
    default: 5,
    min: 0,
    max: 10,
    overridable: false,
    description: 'a test setting',
    ...over,
  }) as SettingDefinition;

describe('setting types', () => {
  it('an integer is a whole number within its bounds', () => {
    const d = integer();
    expect([0, 5, 10].map((v) => fits(d, v))).toEqual([true, true, true]);
    expect(
      [-1, 11, 1.5, Number.NaN, Infinity, '5', null, true, 2 ** 53].map((v) => fits(d, v)),
    ).toEqual([false, false, false, false, false, false, false, false, false]);
  });

  it('an enum is one of its values', () => {
    const d = defineSetting({
      type: 'enum',
      values: ['a', 'b'],
      default: 'a',
      overridable: false,
      description: 'x',
    });
    expect(['a', 'b', 'c', 'A', 1].map((v) => fits(d, v))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('a boolean (a feature flag) is true or false, nothing else', () => {
    const d = defineSetting({
      type: 'boolean',
      default: false,
      overridable: false,
      description: 'x',
    });
    expect([true, false, 0, 1, 'true', null].map((v) => fits(d, v))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it('an integer list is strictly ascending whole numbers within bounds, at most maxItems', () => {
    const d = defineSetting({
      type: 'integerList',
      default: [1, 3],
      min: 1,
      max: 9,
      maxItems: 3,
      overridable: false,
      description: 'x',
    });
    expect(fits(d, [])).toBe(true);
    expect(fits(d, [1, 2, 9])).toBe(true);
    expect(fits(d, [1, 2, 3, 4])).toBe(false); // too many
    expect(fits(d, [3, 2])).toBe(false); // descending
    expect(fits(d, [2, 2])).toBe(false); // repeated
    expect(fits(d, [0])).toBe(false); // below min
    expect(fits(d, [10])).toBe(false); // above max
    expect(fits(d, [1.5])).toBe(false);
    expect(fits(d, ['1'])).toBe(false);
    expect(fits(d, '1,3')).toBe(false);
  });

  it('checkValue returns a fitting value and refuses one that does not, without echoing it', () => {
    expect(checkValue('a.b', integer(), 7)).toBe(7);
    let thrown: unknown;
    try {
      checkValue('a.b', integer(), 123456);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(SettingValueError);
    expect((thrown as Error).message).not.toContain('123456');
  });

  it('a list value comes back as a frozen copy', () => {
    const d = SETTINGS['dunning.retryDays'];
    const input = [1, 2];
    const out = checkValue('dunning.retryDays', d, input);
    expect(out).toEqual([1, 2]);
    expect(out).not.toBe(input);
    expect(Object.isFrozen(out)).toBe(true);
  });
});

describe('audit codes', () => {
  it('turn a dotted camel-case key into a lower-case code', () => {
    expect(settingCode('fee.bps')).toBe('fee_bps');
    expect(settingCode('trial.feeMode')).toBe('trial_fee_mode');
    expect(settingCode('dunning.retryDays')).toBe('dunning_retry_days');
  });
});

describe('registry checks', () => {
  const rule = (keys: string[], holds: SettingRule['holds'] = () => true): SettingRule => ({
    keys,
    description: 'r',
    holds,
  });

  it('the real registry is sound', () => {
    expect(registryProblems(SETTINGS, SETTING_RULES)).toEqual([]);
  });

  it('a key that is not dotted camel case', () => {
    expect(registryProblems({ fee: integer() }, [])).toEqual([
      'fee: a key is dotted camel case, at most 64 long',
    ]);
    expect(registryProblems({ 'Fee.bps': integer() }, [])).toHaveLength(1);
    expect(registryProblems({ 'fee.bps_x': integer() }, [])).toHaveLength(1);
  });

  it('a default outside the bounds, and bounds that make no sense', () => {
    expect(registryProblems({ 'a.b': integer({ default: 11 }) }, [])).toEqual([
      "a.b: the default does not fit the setting's type",
    ]);
    expect(registryProblems({ 'a.b': integer({ min: 10, max: 0, default: 5 }) }, [])).toContain(
      'a.b: min and max must be whole numbers, min <= max',
    );
  });

  it('a float default is refused (money and rates are whole numbers)', () => {
    expect(registryProblems({ 'fee.bps': integer({ default: 8.5 }) }, [])).toEqual([
      "fee.bps: the default does not fit the setting's type",
    ]);
  });

  it('enum values that are not codes, or repeated', () => {
    const e = (values: string[]) =>
      ({
        type: 'enum',
        values,
        default: values[0] ?? 'a',
        overridable: false,
        description: 'x',
      }) as SettingDefinition;
    expect(registryProblems({ 'a.b': e(['A']) }, [])).toContain(
      'a.b: enum values are lower-case codes, at least one',
    );
    expect(registryProblems({ 'a.b': e(['a', 'a']) }, [])).toContain('a.b: repeated enum value');
  });

  it('two keys with the same audit code', () => {
    expect(registryProblems({ 'a.bC': integer(), 'a.b.c': integer() }, [])).toEqual([
      'a.b.c: same audit code as a.bC (a_b_c)',
    ]);
  });

  it('a setting with no description', () => {
    expect(registryProblems({ 'a.b': integer({ description: ' ' }) }, [])).toEqual([
      'a.b: no description',
    ]);
  });

  it('a rule naming an unknown or an overridable setting, or one the defaults break', () => {
    expect(registryProblems({ 'a.b': integer() }, [rule(['a.c'])])).toEqual([
      'rule "r": unknown setting a.c',
    ]);
    expect(registryProblems({ 'a.b': integer({ overridable: true }) }, [rule(['a.b'])])).toEqual([
      'rule "r": a.b is overridable',
    ]);
    expect(registryProblems({ 'a.b': integer() }, [rule(['a.b'], () => false)])).toEqual([
      'rule "r": the defaults break it',
    ]);
  });

  it('defineSetting freezes the definition and its default list', () => {
    const d = defineSetting({
      type: 'integerList',
      default: [1],
      min: 1,
      max: 2,
      maxItems: 1,
      overridable: false,
      description: 'x',
    });
    expect(Object.isFrozen(d)).toBe(true);
    expect(Object.isFrozen(d.default)).toBe(true);
  });
});

describe('the registered settings (ROADMAP P0-20, PRODUCT §3, ARCHITECTURE §4)', () => {
  it('fee.bps: 800 basis points, 0 to 10000, platform-wide', () => {
    expect(SETTINGS['fee.bps']).toMatchObject({
      type: 'integer',
      default: 800,
      min: 0,
      max: 10000,
      overridable: false,
    });
  });

  it('trial.days: 30, overridable per business by platform staff', () => {
    expect(SETTINGS['trial.days']).toMatchObject({
      type: 'integer',
      default: 30,
      overridable: true,
    });
  });

  it('trial.feeMode: waived, the only ruled mode (PRODUCT Q2)', () => {
    expect(SETTINGS['trial.feeMode']).toMatchObject({
      type: 'enum',
      values: ['waived'],
      default: 'waived',
    });
  });

  it('dunning: retries on days 1, 3 and 5, pause on day 7 (PRODUCT Q4)', () => {
    expect(SETTINGS['dunning.retryDays'].default).toEqual([1, 3, 5]);
    expect(SETTINGS['dunning.pauseDay'].default).toBe(7);
    const [pauseAfterRetries] = SETTING_RULES;
    const values: Record<string, unknown> = {
      'dunning.retryDays': [1, 3, 7],
      'dunning.pauseDay': 7,
    };
    expect(pauseAfterRetries?.holds((k) => values[k])).toBe(false);
    values['dunning.retryDays'] = [1, 3, 6];
    expect(pauseAfterRetries?.holds((k) => values[k])).toBe(true);
  });
});
