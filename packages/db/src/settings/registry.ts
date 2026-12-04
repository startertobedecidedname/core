// The platform settings registry: every setting and feature flag, with its type, bounds, default
// and whether one business may have its own value. A value is read only through readSetting() or
// readPlatformSetting() with the key written out, so the dead-settings census (packages/censuses,
// settings.ts) can prove that every setting here is read and nothing reads a key that is not here.
//
// Defaults come from the docs. Where the docs are silent, the value is a build-time choice listed
// as an open question in the PR that added it (CLAUDE.md: build it as a setting with the safe
// default and do not invent the business rule).
import { defineSetting, registryProblems, type SettingRule } from './definitions.js';

export const SETTINGS = Object.freeze({
  'fee.bps': defineSetting({
    type: 'integer',
    default: 800,
    min: 0,
    max: 10000,
    overridable: false,
    description:
      'The service fee rate in integer basis points (8% = 800; PRODUCT §3, ARCHITECTURE §4: ' +
      '0 <= bps <= 10000). The platform rate; per-plan rates come from the price book (P1-20).',
  }),
  'trial.days': defineSetting({
    type: 'integer',
    default: 30,
    min: 0,
    max: 90,
    overridable: true,
    description:
      'Length of the free trial from publish, in days (PRODUCT §3 and J6: a 1-month trial). ' +
      'Platform staff may give one business a different length.',
  }),
  'trial.feeMode': defineSetting({
    type: 'enum',
    values: ['waived'],
    default: 'waived',
    overridable: false,
    description:
      'The service fee during the trial (P1-23). waived: no fee and no fee line until the trial ' +
      'ends (PRODUCT Q2, decided). No other mode is ruled, so none exists.',
  }),
  'dunning.retryDays': defineSetting({
    type: 'integerList',
    default: [1, 3, 5],
    min: 1,
    max: 60,
    maxItems: 10,
    overridable: false,
    description:
      'Days after a failed platform charge on which it is retried, ascending (PRODUCT Q4 ' +
      'default: days 1, 3 and 5).',
  }),
  'dunning.pauseDay': defineSetting({
    type: 'integer',
    default: 7,
    min: 1,
    max: 60,
    overridable: false,
    description:
      'Day after a failed platform charge on which ordering pauses if it is still unpaid ' +
      '(PRODUCT Q4 default: day 7). Always after the last retry.',
  }),
});

export type Settings = typeof SETTINGS;
export type SettingKey = keyof Settings;

export const SETTING_RULES: readonly SettingRule<SettingKey>[] = Object.freeze([
  {
    keys: ['dunning.retryDays', 'dunning.pauseDay'],
    description: 'ordering pauses after the last retry',
    holds: (get) => {
      const retries = get('dunning.retryDays') as readonly number[];
      const pause = get('dunning.pauseDay') as number;
      return retries.every((day) => day < pause);
    },
  },
]);

// A broken registry fails at import, before any value is read or written.
const problems = registryProblems(SETTINGS, SETTING_RULES);
if (problems.length > 0) {
  throw new Error(`settings registry: ${problems.join('; ')}`);
}
