import { describe, expect, it } from 'vitest';
import { scanDiff } from '../src/residue.js';

// Residue fixtures are assembled from parts so that this file does not itself contain residue.
const IF_FALSE = ['if (', 'false) {'].join('');
const AND_FALSE = ['const ok = ready &', '& false;'].join('');
const OR_TRUE = ['const ok = ready |', '| true;'].join('');
const TRUE_OR = ['const ok = true |', '| ready;'].join('');
const ONLY = ['it', 'only("x", () => {});'].join('.');
const SKIP = ['describe', 'skip("x", () => {});'].join('.');

function diff(file: string, start: number, added: string[], removed: string[] = []): string {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${String(start)},${String(removed.length)} +${String(start)},${String(added.length)} @@`,
    ...removed.map((l) => `-${l}`),
    ...added.map((l) => `+${l}`),
    '',
  ].join('\n');
}

describe('scanDiff', () => {
  it('finds residue on an added line and reports file and line', () => {
    const findings = scanDiff(
      diff('packages/money/src/fee.ts', 10, ['const a = 1;', IF_FALSE]),
      [],
    );
    expect(findings).toEqual([
      { file: 'packages/money/src/fee.ts', line: 11, rule: 'if-false', text: IF_FALSE },
    ]);
  });

  it.each([
    ['and-false', AND_FALSE],
    ['or-true', OR_TRUE],
    ['true-or', TRUE_OR],
    ['only', ONLY],
    ['skip', SKIP],
  ])('detects %s', (rule, line) => {
    const findings = scanDiff(diff('apps/api/test/x.test.ts', 1, [line]), []);
    expect(findings.map((f) => f.rule)).toEqual([rule]);
  });

  it('ignores removed lines', () => {
    expect(scanDiff(diff('a.ts', 5, [], [IF_FALSE]), [])).toEqual([]);
  });

  it('ignores files that are not code', () => {
    expect(scanDiff(diff('docs/QUALITY.md', 1, [IF_FALSE]), [])).toEqual([]);
  });

  it('does not flag look-alikes', () => {
    const lines = [
      'const v = ready && falseValue;',
      'const w = trueish || other;',
      'const skipped = result.skipped;',
      'const runner = suite.runIfReady;',
      'const only = items.onlyOne();',
    ];
    expect(scanDiff(diff('a.ts', 1, lines), [])).toEqual([]);
  });

  it('numbers lines correctly across several hunks and files', () => {
    const text = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,0 +2,1 @@',
      '+const x = 1;',
      '@@ -40,2 +41,2 @@',
      '-old();',
      '-old2();',
      '+fine();',
      `+${ONLY}`,
      'diff --git a/b.ts b/b.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/b.ts',
      '@@ -0,0 +1,2 @@',
      '+// header',
      `+${IF_FALSE}`,
      '',
    ].join('\n');
    expect(scanDiff(text, []).map((f) => `${f.file}:${String(f.line)}:${f.rule}`)).toEqual([
      'a.ts:42:only',
      'b.ts:2:if-false',
    ]);
  });

  it('skips a finding that is allow-listed for that file, rule and line text', () => {
    const allowlist = [{ file: 'a.ts', rule: 'if-false', match: IF_FALSE, reason: 'fixture' }];
    expect(scanDiff(diff('a.ts', 1, [IF_FALSE]), allowlist)).toEqual([]);
    expect(scanDiff(diff('a.ts', 1, [ONLY]), allowlist)).toHaveLength(1);
    expect(scanDiff(diff('b.ts', 1, [IF_FALSE]), allowlist)).toHaveLength(1);
  });

  // Review findings on P0-02 (F2, F3, F4, F6).
  it('finds residue split across lines by the formatter, on the line where it starts', () => {
    const lines = ['if (', '  someLongCondition &&', '  false', ') {'];
    expect(scanDiff(diff('a.ts', 10, lines), []).map((f) => `${String(f.line)}:${f.rule}`)).toEqual(
      ['11:and-false'],
    );
    const orTrue = ['const ok =', '  check() ||', '  true;'];
    expect(scanDiff(diff('a.ts', 1, orTrue), []).map((f) => f.rule)).toEqual(['or-true']);
  });

  it('detects the false-and form as well as true-or', () => {
    const line = ['const ok = false &', '& ready;'].join('');
    expect(scanDiff(diff('a.ts', 1, [line]), []).map((f) => f.rule)).toEqual(['false-and']);
  });

  it.each([
    ['describe', 'skip.each([1])("x %s", () => {});'],
    ['it', 'skipIf(true)("x", () => {});'],
    ['it', 'runIf(false)("x", () => {});'],
    ['it', 'only.each([1])("x %s", () => {});'],
  ])('detects the test modifier %s.%s', (head, tail) => {
    const findings = scanDiff(diff('a.test.ts', 1, [[head, tail].join('.')]), []);
    expect(findings).toHaveLength(1);
  });

  it.each([
    ['.github/workflows/ci.yml', ['      run: pnpm test |', '| true'].join('')],
    ['.github/workflows/ci.yml', ['    if: ', 'false'].join('')],
    ['.github/workflows/ci.yml', ['    if: ${{ ', 'false }}'].join('')],
    ['.githooks/pre-push', ['exec scan |', '| true'].join('')],
    ['scripts/check.sh', ['scan |', '| true'].join('')],
    ['packages/money/package.json', ['    "test": "vitest run |', '| true",'].join('')],
  ])('scans %s for switched-off gates', (file, line) => {
    expect(scanDiff(diff(file, 1, [line]), [])).toHaveLength(1);
  });

  it('reads quoted file names', () => {
    const text = [
      'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"',
      '--- "a/caf\\303\\251.ts"',
      '+++ "b/caf\\303\\251.ts"',
      '@@ -1,0 +1,1 @@',
      `+${IF_FALSE}`,
      '',
    ].join('\n');
    expect(scanDiff(text, []).map((f) => f.rule)).toEqual(['if-false']);
  });

  it('treats an added line that starts with "++ " as content, not a file header', () => {
    const text = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,0 +1,3 @@',
      '+++ counter;',
      '+const y = 2;',
      `+${IF_FALSE}`,
      '',
    ].join('\n');
    expect(scanDiff(text, []).map((f) => `${f.file}:${String(f.line)}:${f.rule}`)).toEqual([
      'a.ts:3:if-false',
    ]);
  });
});

// Second review of P0-02: residue that only shows with its context line, exact-text allow-list
// entries, and more ways to switch a workflow or script gate off.
const FALSE = ['fal', 'se'].join('');
const TRUE = ['tr', 'ue'].join('');
const OR = ['|', '|'].join('');
const AND = ['&', '&'].join('');

describe('scanDiff with context lines (--unified=1)', () => {
  // A hunk in `git diff --unified=1` form: ' ' context, '-' removed, '+' added.
  function hunk(file: string, start: number, lines: string[]): string {
    const oldCount = lines.filter((l) => !l.startsWith('+')).length;
    const newCount = lines.filter((l) => !l.startsWith('-')).length;
    return [
      `diff --git a/${file} b/${file}`,
      `--- a/${file}`,
      `+++ b/${file}`,
      `@@ -${String(start)},${String(oldCount)} +${String(start)},${String(newCount)} @@`,
      ...lines,
      '',
    ].join('\n');
  }

  it('finds an operand replaced by false when the operator is on the unchanged line above', () => {
    const text = hunk('packages/money/src/refund.ts', 20, [
      `     order.paid ${AND}`,
      '-    customerHasNoOpenDispute(order)',
      `+    ${FALSE}`,
      '   ) {',
    ]);
    expect(scanDiff(text, []).map((f) => `${String(f.line)}:${f.rule}:${f.text}`)).toEqual([
      `21:and-false:${FALSE}`,
    ]);
  });

  it('finds an operand replaced by true after an unchanged or-operator', () => {
    const text = hunk('apps/api/src/auth.ts', 5, [
      `     isOwner(user) ${OR}`,
      '-    isAdmin(user)',
      `+    ${TRUE}`,
    ]);
    expect(scanDiff(text, []).map((f) => f.rule)).toEqual(['or-true']);
  });

  it('does not report residue that lies wholly in unchanged context', () => {
    const text = hunk('a.ts', 1, [` const legacy = ready ${OR} ${TRUE};`, '+const b = 2;']);
    expect(scanDiff(text, [])).toEqual([]);
  });

  it('treats added lines around a removed line as one block', () => {
    const text = hunk('a.ts', 1, [`+const ok = ready ${AND}`, '-  old', `+  ${FALSE};`]);
    expect(scanDiff(text, []).map((f) => `${String(f.line)}:${f.rule}`)).toEqual(['1:and-false']);
  });
});

describe('exact-text allow-list entries', () => {
  const prepare = `"prepare": "git config core.hooksPath .githooks ${OR} ${TRUE}"`;
  const allowlist = [{ file: 'package.json', rule: 'or-true', match: prepare, reason: 'fixture' }];

  it('allows only the exact line, with or without a trailing comma', () => {
    expect(scanDiff(diff('package.json', 3, [`    ${prepare}`]), allowlist)).toEqual([]);
    expect(scanDiff(diff('package.json', 3, [`    ${prepare},`]), allowlist)).toEqual([]);
  });

  it('still reports another or-true in the same file', () => {
    const lint = `"lint": "turbo run lint ${OR} ${TRUE}",`;
    const findings = scanDiff(diff('package.json', 3, [`    ${lint}`]), allowlist);
    expect(findings.map((f) => f.rule)).toEqual(['or-true']);
  });
});

describe('workflow and script gate switches', () => {
  it.each([
    ['continue-on-error', '.github/workflows/ci.yml', `        continue-on-error: ${TRUE}`],
    ['yaml-if-false', '.github/workflows/ci.yml', `        if: '${FALSE}'`],
    ['yaml-if-false', '.github/workflows/ci.yml', `        if: "${FALSE}"`],
    ['or-noop', '.githooks/pre-push', `gitleaks git . ${OR} :`],
    ['or-exit-0', 'scripts/check.sh', `pnpm audit ${OR} exit 0`],
  ])('detects %s in %s', (rule, file, line) => {
    expect(scanDiff(diff(file, 1, [line]), []).map((f) => f.rule)).toEqual([rule]);
  });

  it('does not flag the safe forms', () => {
    const lines = [
      `        continue-on-error: ${FALSE}`,
      '        if: ${{ !cancelled() }}',
      `pnpm audit ${OR} exit 1`,
      'x=${y:-default}',
    ];
    expect(scanDiff(diff('.github/workflows/ci.yml', 1, lines), [])).toEqual([]);
  });
});
