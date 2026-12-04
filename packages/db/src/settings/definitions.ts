// Setting definitions: the types a setting may have, and the checks every value passes on write
// and on read. Pure code, no I/O. The registry of real settings is registry.ts.
//
// A key is dotted camel case (`fee.bps`, `trial.feeMode`). Money-related values carry their unit in
// the key (`fee.bps`: integer basis points, ARCHITECTURE §4); no setting holds a float.
// A feature flag is a boolean setting.

/** A whole number from `min` to `max`. */
export interface IntegerSetting {
  readonly type: 'integer';
  readonly default: number;
  readonly min: number;
  readonly max: number;
}

/** One of a fixed list of lower-case codes. */
export interface EnumSetting<V extends string = string> {
  readonly type: 'enum';
  readonly values: readonly V[];
  readonly default: V;
}

/** On or off. A feature flag is one of these. */
export interface BooleanSetting {
  readonly type: 'boolean';
  readonly default: boolean;
}

/** A strictly ascending list of whole numbers, each from `min` to `max`, at most `maxItems`. */
export interface IntegerListSetting {
  readonly type: 'integerList';
  readonly default: readonly number[];
  readonly min: number;
  readonly max: number;
  readonly maxItems: number;
}

export type SettingShape = IntegerSetting | EnumSetting | BooleanSetting | IntegerListSetting;

interface SettingCommon {
  /** What the setting controls, and where the default comes from (a doc reference). */
  readonly description: string;
  /**
   * True when one business may have its own value (a business override). Only platform staff set
   * one (writeBusinessSetting); reads prefer it to the platform value.
   */
  readonly overridable: boolean;
}

export type SettingDefinition = SettingShape & SettingCommon;

/** The value type of a definition. */
export type ValueOf<D extends SettingDefinition> = D extends IntegerSetting
  ? number
  : D extends EnumSetting<infer V>
    ? V
    : D extends BooleanSetting
      ? boolean
      : D extends IntegerListSetting
        ? readonly number[]
        : never;

/** A JSON value as stored. */
export type StoredValue = number | string | boolean | readonly number[];

/** A stored or written value does not fit its setting's type. Never carries the value itself. */
export class SettingValueError extends Error {
  readonly code = 'invalid_setting_value';
  constructor(readonly key: string) {
    super(`setting ${key}: the value does not fit the setting's type`);
    this.name = 'SettingValueError';
  }
}

const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/** True when `value` fits `shape`. */
export function fits(shape: SettingShape, value: unknown): boolean {
  switch (shape.type) {
    case 'integer':
      return isWhole(value) && value >= shape.min && value <= shape.max;
    case 'enum':
      return typeof value === 'string' && shape.values.includes(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'integerList':
      return (
        Array.isArray(value) &&
        value.length <= shape.maxItems &&
        value.every(
          (item: unknown, i) =>
            isWhole(item) &&
            item >= shape.min &&
            item <= shape.max &&
            (i === 0 || item > (value[i - 1] as number)),
        )
      );
  }
}

/** `value` if it fits the setting, or a SettingValueError. Lists come back as a frozen copy. */
export function checkValue<D extends SettingDefinition>(
  key: string,
  definition: D,
  value: unknown,
): ValueOf<D> {
  if (!fits(definition, value)) throw new SettingValueError(key);
  return (Array.isArray(value) ? Object.freeze([...(value as number[])]) : value) as ValueOf<D>;
}

/** Dotted camel case: `fee.bps`, `trial.feeMode`; at least two parts. */
export const SETTING_KEY = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;
export const MAX_KEY_LENGTH = 64;
const ENUM_VALUE = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * The key as an audit code (`fee.bps` → `fee_bps`, `trial.feeMode` → `trial_fee_mode`), the form
 * the audit log's `field` meta key takes (lower-case code, at most 64).
 */
export function settingCode(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/\./g, '_');
}

/** The problems with one definition: bounds that make no sense, or a default that does not fit. */
function definitionProblems(key: string, d: SettingDefinition): string[] {
  const problems: string[] = [];
  if (!SETTING_KEY.test(key) || key.length > MAX_KEY_LENGTH) {
    problems.push(`${key}: a key is dotted camel case, at most ${String(MAX_KEY_LENGTH)} long`);
  }
  if (d.description.trim() === '') problems.push(`${key}: no description`);
  if (d.type === 'integer' || d.type === 'integerList') {
    if (!isWhole(d.min) || !isWhole(d.max) || d.min > d.max) {
      problems.push(`${key}: min and max must be whole numbers, min <= max`);
    }
  }
  if (d.type === 'integerList' && (!isWhole(d.maxItems) || d.maxItems < 1)) {
    problems.push(`${key}: maxItems must be a whole number, 1 or more`);
  }
  if (d.type === 'enum') {
    if (d.values.length === 0 || !d.values.every((v) => ENUM_VALUE.test(v))) {
      problems.push(`${key}: enum values are lower-case codes, at least one`);
    }
    if (new Set(d.values).size !== d.values.length) problems.push(`${key}: repeated enum value`);
  }
  if (!fits(d, d.default)) problems.push(`${key}: the default does not fit the setting's type`);
  return problems;
}

/**
 * A rule over several settings' values together, checked on every write of one of them. Its
 * settings are never overridable, so the platform values are the only ones it has to hold for.
 */
export interface SettingRule<K extends string = string> {
  readonly keys: readonly K[];
  readonly description: string;
  /** True when the values hold together. `get` returns each key's value. */
  readonly holds: (get: (key: K) => unknown) => boolean;
}

/** The problems with a registry and its rules; empty means it is sound. */
export function registryProblems(
  settings: Readonly<Record<string, SettingDefinition>>,
  rules: readonly SettingRule[],
): string[] {
  const problems = Object.entries(settings).flatMap(([key, d]) => definitionProblems(key, d));
  const codes = new Map<string, string>();
  for (const key of Object.keys(settings)) {
    const code = settingCode(key);
    const other = codes.get(code);
    if (other !== undefined) problems.push(`${key}: same audit code as ${other} (${code})`);
    codes.set(code, key);
    if (code.length > 64) problems.push(`${key}: audit code longer than 64`);
  }
  for (const rule of rules) {
    for (const key of rule.keys) {
      const d = Object.hasOwn(settings, key) ? settings[key] : undefined;
      if (d === undefined) problems.push(`rule "${rule.description}": unknown setting ${key}`);
      else if (d.overridable) {
        problems.push(`rule "${rule.description}": ${key} is overridable`);
      }
    }
    const defaults = (key: string) => settings[key]?.default;
    if (problems.length === 0 && !rule.holds(defaults)) {
      problems.push(`rule "${rule.description}": the defaults break it`);
    }
  }
  return problems;
}

/**
 * Declares one setting. Used only in registry.ts, as `'key': defineSetting({...})` (the
 * dead-settings census reads it there). The `const` type parameter keeps enum values literal.
 */
export function defineSetting<const D extends SettingDefinition>(definition: D): D {
  if (Array.isArray(definition.default)) Object.freeze(definition.default);
  if (definition.type === 'enum') Object.freeze(definition.values);
  return Object.freeze(definition);
}
