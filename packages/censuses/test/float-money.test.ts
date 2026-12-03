import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FLOAT_MONEY_EXEMPT_PREFIXES,
  applyAllowList,
  isMoneyName,
  scanFloatMoney,
  type FloatMoneyAllowEntry,
} from '../src/float-money.js';
import { describeFindings } from '../src/finding.js';
import { listSourceFiles, readSourceFiles, repoRoot } from '../src/source-files.js';

const scan = (text: string, path = 'apps/api/src/planted.ts') => scanFloatMoney({ path, text });

describe('float-money census: money-like names', () => {
  it.each([
    'price', 'unitPrice', 'prices', 'amount', 'amountMinor', 'refund_amount', 'total', 'grandTotal',
    'subtotal', 'subTotal', 'fee', 'serviceFees', 'tax', 'taxes', 'lineTax', 'TOTAL_PRICE', 'baseMinor',
  ])('%s is money-like', (name) => {
    expect(isMoneyName(name)).toBe(true);
  }); // prettier-ignore

  it.each([
    'quantity',
    'count',
    'priceless',
    'taxonomy',
    'feedback',
    'totally',
    'minority',
    'bps',
    'ratio',
  ])('%s is not money-like', (name) => {
    expect(isMoneyName(name)).toBe(false);
  });
});

describe('float-money census: planted violations fail with file, line and rule', () => {
  it.each([
    ['parseFloat on a price', 'const x = 1;\nconst p = parseFloat(input.price);', 2, 'float-parse'],
    [
      'Number.parseFloat on an amount',
      'const a = Number.parseFloat(amountText);',
      1,
      'float-parse',
    ],
    ['Number() on an amountMinor', 'const a = Number(row.amountMinor);', 1, 'float-parse'],
    ['toFixed on a total', '\n\nconst s = total.toFixed(2);', 3, 'float-format'],
    ['toFixed on an element of fees', 'const s = fees[0].toFixed(2);', 1, 'float-format'],
    ['times a fractional rate', 'const fee = subtotal * 0.08;', 1, 'float-arith'],
    ['fractional rate on the left', 'const fee = 0.08 * order.subtotal;', 1, 'float-arith'],
    ['cents conversion', 'const cents = Math.round(price * 100);', 1, 'float-arith'],
    ['division of money', 'const major = amountMinor / 100;', 1, 'float-arith'],
    ['division of money by a variable', 'const each = total / people;', 1, 'float-arith'],
    ['compound assignment', 'let tax = 5;\ntax *= 1.2;', 2, 'float-arith'],
    ['compound division', 'let total = 5;\ntotal /= 3;', 2, 'float-arith'],
    ['element access by name', "const t = parseFloat(row['total']);", 1, 'float-parse'],
    ['in a .tsx file', 'export const X = () => <b>{price.toFixed(2)}</b>;', 1, 'float-format'],
  ])('%s', (_name, text, line, rule) => {
    const path =
      rule === 'float-format' && text.includes('<b>') ? 'apps/web/x.tsx' : 'apps/api/x.ts';
    const findings = scan(text, path);
    expect(findings, describeFindings(findings)).toEqual([
      expect.objectContaining({ file: path, line, rule }),
    ]);
  });

  it('reports each violation in a file on its own line', () => {
    const findings = scan('const a = parseFloat(price);\nconst b = total.toFixed(2);\n');
    expect(findings.map((f) => [f.line, f.rule])).toEqual([
      [1, 'float-parse'],
      [2, 'float-format'],
    ]);
  });
});

describe('float-money census: integer money code passes', () => {
  it.each([
    ['integer quantity', 'const line = unitPriceMinor * quantity;'],
    ['integer literal multiple', 'const double = price * 2;'],
    ['addition', 'const total = subtotal + tax;'],
    ['parseFloat of something else', 'const ratio = parseFloat(input.ratio);'],
    ['Number of something else', 'const n = Number(count);'],
    ['toFixed of something else', 'const s = ratio.toFixed(2);'],
    ['division of something else', 'const half = width / 2;'],
    ['money package calls', "const fee = multiplyBps(money(baseMinor, 'USD'), 800);"],
    ['a string that mentions money', "const s = 'parseFloat(price) * 0.08';"],
    ['a comment that mentions money', '// const fee = subtotal * 0.08;'],
    ['Number() without arguments', 'const n = Number();'],
  ])('%s', (_name, text) => {
    expect(scan(text)).toEqual([]);
  });
});

describe('float-money census: allow-list', () => {
  const finding = scan('const a = parseFloat(price);', 'apps/api/a.ts');
  const entry: FloatMoneyAllowEntry = {
    file: 'apps/api/a.ts',
    rule: 'float-parse',
    match: 'const a = parseFloat(price);',
    reason: 'test',
  };

  it('removes exactly the allow-listed line', () => {
    expect(applyAllowList(finding, [entry], () => 'const a = parseFloat(price);')).toEqual({
      remaining: [],
      stale: [],
    });
  });

  it('reports an entry that matches no finding as stale', () => {
    const result = applyAllowList([], [entry], () => '');
    expect(result.stale).toEqual([entry]);
  });

  it('does not let an entry for one rule hide another rule', () => {
    const other = { ...entry, rule: 'float-format' };
    const result = applyAllowList(finding, [other], () => 'const a = parseFloat(price);');
    expect(result.remaining).toHaveLength(1);
    expect(result.stale).toEqual([other]);
  });
});

describe('float-money census: the repository', () => {
  const root = repoRoot();
  const allowList = JSON.parse(
    readFileSync(join(import.meta.dirname, '../float-money-allowlist.json'), 'utf8'),
  ) as FloatMoneyAllowEntry[];
  const files = readSourceFiles(
    root,
    listSourceFiles(root).filter((f) => !FLOAT_MONEY_EXEMPT_PREFIXES.some((p) => f.startsWith(p))),
  );
  const lineOf = (file: string, line: number) =>
    files.find((f) => f.path === file)?.text.split('\n')[line - 1] ?? '';
  const result = applyAllowList(files.flatMap(scanFloatMoney), allowList, lineOf);

  it('scans a real set of files (the walk is not empty)', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.path === 'packages/censuses/src/float-money.ts')).toBe(true);
  });

  it('has no float money outside packages/money', () => {
    expect(result.remaining, describeFindings(result.remaining)).toEqual([]);
  });

  it('has no stale allow-list entries', () => {
    expect(result.stale).toEqual([]);
  });

  it('gives every allow-list entry a reason', () => {
    for (const entry of allowList) {
      expect(entry.reason.trim().length, JSON.stringify(entry)).toBeGreaterThan(10);
    }
  });
});
