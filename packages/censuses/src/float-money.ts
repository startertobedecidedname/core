// Float-money census (QUALITY §4): money is integer minor units, so float parsing, float
// formatting and float arithmetic on anything named like money fail, outside packages/money.
// It parses each file with the TypeScript compiler, so strings and comments never match
// (ENGINEERING-LESSONS #19).
import ts from 'typescript';

import type { Finding, SourceFile } from './finding.js';

/** packages/money owns money math; it is checked by its own tests instead. */
export const FLOAT_MONEY_EXEMPT_PREFIXES: readonly string[] = ['packages/money/'];

const MONEY_WORDS = new Set([
  'price', 'prices', 'amount', 'amounts', 'total', 'totals', 'subtotal', 'subtotals',
  'fee', 'fees', 'tax', 'taxes',
]); // prettier-ignore

/** Splits camelCase, PascalCase, snake_case and SCREAMING_CASE names into lower-case words. */
function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== '')
    .map((w) => w.toLowerCase());
}

/** A name like `price`, `amount`, `total`, `fee`, `tax`, `subtotal` (any word of it), or `*Minor`. */
export function isMoneyName(name: string): boolean {
  const parts = words(name);
  return parts.some((w) => MONEY_WORDS.has(w)) || parts.at(-1) === 'minor';
}

/** True when the expression refers to a money-named identifier, property or string key. */
function mentionsMoney(node: ts.Node): boolean {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return isMoneyName(node.text);
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    isMoneyName(node.argumentExpression.text)
  ) {
    return true;
  }
  return ts.forEachChild(node, (child) => (mentionsMoney(child) ? true : undefined)) ?? false;
}

/** A literal like 0.08, 1.5 or 8e-2, or the 100 of a cents conversion. */
function isFloatishLiteral(node: ts.Node): boolean {
  if (!ts.isNumericLiteral(node)) return false;
  const value = Number(node.text);
  return !Number.isInteger(value) || value === 100;
}

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const MULTIPLY = new Set([ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.AsteriskEqualsToken]);
const DIVIDE = new Set([ts.SyntaxKind.SlashToken, ts.SyntaxKind.SlashEqualsToken]);

/** Scans one file and returns its float-money findings, in source order. */
export function scanFloatMoney(file: SourceFile): Finding[] {
  const source = ts.createSourceFile(
    file.path,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(file.path),
  );
  const findings: Finding[] = [];
  const report = (node: ts.Node, rule: string, message: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    findings.push({ file: file.path, line: line + 1, rule, message });
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isFloatParse =
        (ts.isIdentifier(callee) && (callee.text === 'parseFloat' || callee.text === 'Number')) ||
        (ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === 'Number' &&
          callee.name.text === 'parseFloat');
      if (isFloatParse && node.arguments.some(mentionsMoney)) {
        report(node, 'float-parse', `${callee.getText(source)}() on money: use parse() or money()`);
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        (callee.name.text === 'toFixed' || callee.name.text === 'toPrecision') &&
        mentionsMoney(callee.expression)
      ) {
        report(node, 'float-format', `${callee.name.text}() on money: use format()`);
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      const floatMultiply =
        MULTIPLY.has(op) &&
        ((isFloatishLiteral(node.right) && mentionsMoney(node.left)) ||
          (isFloatishLiteral(node.left) && mentionsMoney(node.right)));
      const moneyDivide = DIVIDE.has(op) && mentionsMoney(node.left);
      if (floatMultiply || moneyDivide) {
        report(
          node,
          'float-arith',
          `float arithmetic on money: use multiplyBps(), multiplyRatio() or allocate()`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

/** An allowed finding: the exact text of one line (trimmed), in one file, for one rule. */
export interface FloatMoneyAllowEntry {
  file: string;
  rule: string;
  match: string;
  reason: string;
}

/**
 * Removes allow-listed findings. Returns the findings left and the entries that matched nothing
 * (stale entries fail too, so the list cannot outlive the code it excuses).
 */
export function applyAllowList(
  findings: readonly Finding[],
  allowList: readonly FloatMoneyAllowEntry[],
  lineOf: (file: string, line: number) => string,
): { remaining: Finding[]; stale: FloatMoneyAllowEntry[] } {
  const used = new Set<FloatMoneyAllowEntry>();
  const remaining = findings.filter((finding) => {
    const text = lineOf(finding.file, finding.line).trim();
    const entry = allowList.find(
      (e) => e.file === finding.file && e.rule === finding.rule && e.match.trim() === text,
    );
    if (entry) used.add(entry);
    return entry === undefined;
  });
  return { remaining, stale: allowList.filter((e) => !used.has(e)) };
}
