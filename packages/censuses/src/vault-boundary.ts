// The vault boundary census (ARCHITECTURE §8): business secrets are decrypted only inside
// packages/vault. The package's entry point exports no decrypt; this census keeps every other file
// from reaching around it. Outside packages/vault, it is a finding to:
// - import a subpath of the package (`@platform/vault/...`), or reach into its folder by a
//   relative path: only `@platform/vault` itself is public (`vault/internal-import`);
// - import the KMS client, which unwraps the vault's data keys (`vault/kms-import`);
// - name a decrypt primitive: Node's `createDecipheriv`, or WebCrypto's `subtle.decrypt`
//   (`vault/decipher`). WebCrypto is matched by the name `subtle` before `.decrypt`; an alias of
//   `subtle` under another name is not followed (review's duty, like any aliasing in a census).
// Code is read through the TypeScript AST, so a name inside a string or a comment is not a finding
// (ENGINEERING-LESSONS #19). Static imports and re-exports, `import()`, `require()` and
// `import x = require()` are all checked.
import path from 'node:path';
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const VAULT_DIR = 'packages/vault/';
const VAULT_PACKAGE = '@platform/vault';
const KMS_MODULES = new Set(['@aws-sdk/client-kms']);

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** The module specifier a node loads, if it is an import, re-export, import() or require(). */
function specifierOf(node: ts.Node): ts.StringLiteralLike | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteralLike(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier;
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference) &&
    ts.isStringLiteralLike(node.moduleReference.expression)
  ) {
    return node.moduleReference.expression;
  }
  if (ts.isCallExpression(node)) {
    const [first] = node.arguments;
    const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
    const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
    if ((isImport || isRequire) && first !== undefined && ts.isStringLiteralLike(first)) {
      return first;
    }
  }
  if (ts.isImportTypeNode(node)) {
    const arg = node.argument;
    if (ts.isLiteralTypeNode(arg) && ts.isStringLiteralLike(arg.literal)) return arg.literal;
  }
  return undefined;
}

/** True when `specifier`, loaded from `file`, names packages/vault's internals. */
function reachesIntoVault(file: string, specifier: string): boolean {
  if (specifier.startsWith(`${VAULT_PACKAGE}/`)) return true;
  if (!specifier.startsWith('.')) return false;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  return `${target}/`.startsWith(VAULT_DIR);
}

/** True for `x.subtle.decrypt` and `subtle.decrypt` (WebCrypto). */
function isSubtleDecrypt(node: ts.Node): boolean {
  if (!ts.isPropertyAccessExpression(node) || node.name.text !== 'decrypt') return false;
  const target = node.expression;
  return (
    (ts.isIdentifier(target) && target.text === 'subtle') ||
    (ts.isPropertyAccessExpression(target) && target.name.text === 'subtle')
  );
}

function findingsIn(source: SourceFile): Finding[] {
  const sf = ts.createSourceFile(
    source.path,
    source.text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(source.path),
  );
  const out: Finding[] = [];
  const add = (node: ts.Node, rule: string, message: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    out.push({ file: source.path, line: line + 1, rule, message });
  };
  const visit = (node: ts.Node): void => {
    const specifier = specifierOf(node);
    if (specifier !== undefined) {
      if (reachesIntoVault(source.path, specifier.text)) {
        add(
          specifier,
          'vault/internal-import',
          `only '${VAULT_PACKAGE}' is public; '${specifier.text}' reaches into the vault`,
        );
      }
      if (KMS_MODULES.has(specifier.text)) {
        add(
          specifier,
          'vault/kms-import',
          `'${specifier.text}' is imported by packages/vault only`,
        );
      }
    }
    const named =
      (ts.isIdentifier(node) && node.text === 'createDecipheriv') ||
      (ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === 'createDecipheriv');
    if (named) {
      add(node, 'vault/decipher', 'decrypting happens inside packages/vault only (Vault.use)');
    } else if (isSubtleDecrypt(node)) {
      add(node, 'vault/decipher', 'decrypting happens inside packages/vault only (Vault.use)');
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Every vault-boundary finding in `sources` (repo-relative paths), files inside the vault excepted. */
export function checkVaultBoundary(sources: readonly SourceFile[]): Finding[] {
  return sortFindings(sources.filter((s) => !s.path.startsWith(VAULT_DIR)).flatMap(findingsIn));
}
