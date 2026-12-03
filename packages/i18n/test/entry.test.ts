import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Review B, item 4: the runtime entry stays light. The pseudo-locale generator (ICU parser and
// printer) is a separate export, `@platform/i18n/pseudo`, used only by the generator script and
// tests, so a client bundle that imports `@platform/i18n` never ships it.
const srcDir = path.resolve(import.meta.dirname, '../src');

function importsOf(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Every module specifier reachable from a source file, following relative .ts imports. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const files = [entry];
  for (let file = files.pop(); file !== undefined; file = files.pop()) {
    for (const spec of importsOf(file)) {
      if (seen.has(spec)) continue;
      seen.add(spec);
      if (spec.startsWith('.') && spec.endsWith('.js')) {
        files.push(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')));
      }
    }
  }
  return seen;
}

describe('runtime entry', () => {
  const specs = reachable(path.join(srcDir, 'index.ts'));

  it('reaches use-intl and the catalogues (the walk itself works)', () => {
    expect(specs).toContain('use-intl/core');
    expect([...specs].some((s) => s.endsWith('/messages/en/common.json'))).toBe(true);
  });

  it('never reaches the pseudo-locale generator or the ICU parser', () => {
    expect([...specs].filter((s) => /pseudo|icu-messageformat-parser/.test(s))).toEqual([]);
  });

  it('loads each locale with a dynamic import, so a bundle holds one locale at a time', () => {
    const messages = readFileSync(path.join(srcDir, 'messages.ts'), 'utf8');
    const sf = ts.createSourceFile('messages.ts', messages, ts.ScriptTarget.Latest, true);
    let staticCatalogueImports = 0;
    sf.forEachChild((node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text.endsWith('.json') &&
        node.importClause?.isTypeOnly !== true
      ) {
        staticCatalogueImports++;
      }
    });
    expect(staticCatalogueImports).toBe(0);
  });
});
