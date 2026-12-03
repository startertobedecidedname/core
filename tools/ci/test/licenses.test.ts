import { describe, expect, it } from 'vitest';
import { checkLicenses, type LicensePolicy, type LicenseReport } from '../src/licenses.js';

const policy: LicensePolicy = {
  allowed: ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'ISC'],
  exceptions: [],
};

function report(entries: { name: string; version?: string; license: string }[]): LicenseReport {
  const out: LicenseReport = {};
  for (const e of entries) {
    (out[e.license] ??= []).push({
      name: e.name,
      versions: [e.version ?? '1.0.0'],
      license: e.license,
    });
  }
  return out;
}

describe('checkLicenses', () => {
  it('passes when every licence is on the allow-list', () => {
    expect(
      checkLicenses(
        report([
          { name: 'a', license: 'MIT' },
          { name: 'b', license: 'Apache-2.0' },
        ]),
        policy,
      ),
    ).toEqual([]);
  });

  it.each(['GPL-3.0-only', 'GPL-2.0-or-later', 'AGPL-3.0-only', 'LGPL-3.0', 'SSPL-1.0'])(
    'refuses a %s dependency and names it',
    (license) => {
      const problems = checkLicenses(
        report([{ name: 'copyleft-pkg', version: '2.1.0', license }]),
        policy,
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('copyleft-pkg@2.1.0');
      expect(problems[0]).toContain(license);
    },
  );

  it('refuses a package with no declared licence', () => {
    const problems = checkLicenses(report([{ name: 'mystery', license: 'Unknown' }]), policy);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('mystery');
  });

  it('accepts an OR expression when one side is allowed', () => {
    expect(
      checkLicenses(report([{ name: 'dual', license: '(MIT OR GPL-3.0-only)' }]), policy),
    ).toEqual([]);
  });

  it('refuses an AND expression when one side is not allowed', () => {
    const problems = checkLicenses(
      report([{ name: 'both', license: 'MIT AND GPL-2.0-only' }]),
      policy,
    );
    expect(problems).toHaveLength(1);
  });

  it('handles nested expressions', () => {
    expect(
      checkLicenses(report([{ name: 'n', license: '(MIT AND (ISC OR GPL-3.0-only))' }]), policy),
    ).toEqual([]);
    expect(
      checkLicenses(report([{ name: 'm', license: '(GPL-3.0-only AND (ISC OR MIT))' }]), policy),
    ).toHaveLength(1);
  });

  it('refuses a malformed expression', () => {
    expect(checkLicenses(report([{ name: 'bad', license: '(MIT OR' }]), policy)).toHaveLength(1);
  });

  it('allows a listed exception for that exact package and licence only', () => {
    const withException: LicensePolicy = {
      ...policy,
      exceptions: [{ name: 'special', license: 'CC-BY-4.0', reason: 'data file only' }],
    };
    expect(
      checkLicenses(report([{ name: 'special', license: 'CC-BY-4.0' }]), withException),
    ).toEqual([]);
    expect(
      checkLicenses(
        report([
          { name: 'other', license: 'CC-BY-4.0' },
          { name: 'special', license: 'CC-BY-4.0' },
        ]),
        withException,
      ),
    ).toHaveLength(1);
  });

  it('fails on a stale exception that matches no installed package', () => {
    const withException: LicensePolicy = {
      ...policy,
      exceptions: [{ name: 'gone', license: 'CC-BY-4.0', reason: 'was used once' }],
    };
    const problems = checkLicenses(report([{ name: 'a', license: 'MIT' }]), withException);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/stale exception/);
  });
});
