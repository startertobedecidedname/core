// The vault boundary census (ARCHITECTURE §8): business secrets are decrypted only inside
// packages/vault. The package's entry point exports no decrypt; this census keeps every other file
// from reaching around it. Outside packages/vault, it is a finding to:
// - import a subpath of the package (`@platform/vault/...`), or reach into its folder by a
//   relative path: only `@platform/vault` itself is public (`vault/internal-import`);
// - import the KMS client, which unwraps the vault's data keys, or any subpath of it, or name it
//   in a string (a loader such as `createRequire(...)('@aws-sdk/client-kms')`) (`vault/kms-import`);
// - load a module whose name is not a literal (`import(x)`, `require(x)`): the census could not
//   check it (`vault/dynamic-load`);
// - name a decrypt primitive: Node's `createDecipheriv` or `Decipheriv`, or WebCrypto's `decrypt`
//   or `unwrapKey` on `subtle` (`vault/decipher`). Indexing with the name in a string counts
//   (`x['decrypt']`, on anything), and so does indexing `subtle`, `crypto` or an import of Node's
//   crypto module with anything but a literal (`c['createDe' + 'cipheriv']`);
// - call or take a key provider's `unwrap` or `rewrap`, which hand back or move a data key outside
//   Vault.use and its audit (`vault/key-unwrap`): any property, index or destructuring of those
//   names.
// Destructuring `decrypt` or `unwrapKey` from `subtle`, `Reflect.get` on crypto or with those names,
// and a variable set to `require('node:crypto')` or `await import('node:crypto')` count too. A
// key provider's `unwrap` takes arguments, so a call with none (zod's `.unwrap()`) is not a finding.
// A census catches mistakes, not a determined insider: an alias it cannot follow (a value passed
// through a function, a module name built at run time, a third-party cipher library) stays
// review's duty, as does every new dependency (GUARDRAILS §2.8).
// Code is read through the TypeScript AST, so a name inside a string or a comment is not a finding
// (ENGINEERING-LESSONS #19). Static imports and re-exports, `import()`, `require()` and
// `import x = require()` are all checked.
import path from 'node:path';
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const VAULT_DIR = 'packages/vault/';
// This file names what it looks for, so its own code is not visited.
const CENSUS_FILE = 'packages/censuses/src/vault-boundary.ts';
const VAULT_PACKAGE = '@platform/vault';
const KMS_MODULE = '@aws-sdk/client-kms';
const CRYPTO_MODULES = new Set(['node:crypto', 'crypto']);
const DECIPHER_NAMES = new Set(['createDecipheriv', 'Decipheriv']);
const SUBTLE_NAMES = new Set(['decrypt', 'unwrapKey']);
const UNWRAP_NAMES = new Set(['unwrap', 'rewrap']);

/** The KMS client or any subpath of it. */
function isKmsModule(specifier: string): boolean {
  return specifier === KMS_MODULE || specifier.startsWith(`${KMS_MODULE}/`);
}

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

/** True for `subtle` and `x.subtle`. */
function isSubtle(node: ts.Expression): boolean {
  return (
    (ts.isIdentifier(node) && node.text === 'subtle') ||
    (ts.isPropertyAccessExpression(node) && node.name.text === 'subtle')
  );
}

/** A dynamic `import(x)` or `require(x)` whose argument is not a literal. */
function isDynamicLoad(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
  const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
  const [first] = node.arguments;
  return (isImport || isRequire) && first !== undefined && !ts.isStringLiteralLike(first);
}

/** `require('node:crypto')` or `import('node:crypto')`, awaited or not. */
function loadsCrypto(node: ts.Expression | undefined): boolean {
  if (node === undefined) return false;
  const inner = ts.isAwaitExpression(node) ? node.expression : node;
  if (!ts.isCallExpression(inner)) return false;
  const isImport = inner.expression.kind === ts.SyntaxKind.ImportKeyword;
  const isRequire = ts.isIdentifier(inner.expression) && inner.expression.text === 'require';
  const [first] = inner.arguments;
  return (
    (isImport || isRequire) &&
    first !== undefined &&
    ts.isStringLiteralLike(first) &&
    CRYPTO_MODULES.has(first.text)
  );
}

/**
 * The names a file binds to Node's crypto module: `import * as c`, `import c`, `import c =
 * require(...)`, and a variable set to `require(...)` or `await import(...)`.
 */
function cryptoBindings(sf: ts.SourceFile): Set<string> {
  const names = new Set(['crypto']);
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      loadsCrypto(node.initializer)
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const statement of sf.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      CRYPTO_MODULES.has(statement.moduleSpecifier.text)
    ) {
      const clause = statement.importClause;
      if (clause?.name) names.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
    }
    if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      ts.isStringLiteralLike(statement.moduleReference.expression) &&
      CRYPTO_MODULES.has(statement.moduleReference.expression.text)
    ) {
      names.add(statement.name.text);
    }
  }
  return names;
}

/** True for `subtle`, `x.subtle` or one of the file's crypto bindings. */
function isCryptoTarget(node: ts.Expression, crypto: ReadonlySet<string>): boolean {
  return isSubtle(node) || (ts.isIdentifier(node) && crypto.has(node.text));
}

/** True when `node` names or reaches a decrypt primitive (`vault/decipher`). */
function decipherUse(node: ts.Node, crypto: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(node) && DECIPHER_NAMES.has(node.text)) return true;
  // `const { decrypt } = crypto.subtle`, `const { unwrapKey: u } = subtle`.
  if (ts.isBindingElement(node)) {
    const name = node.propertyName ?? node.name;
    const declaration = node.parent.parent;
    return (
      (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) &&
      SUBTLE_NAMES.has(name.text) &&
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer !== undefined &&
      isCryptoTarget(declaration.initializer, crypto)
    );
  }
  // `Reflect.get(crypto.subtle, ...)`, `Reflect.get(x, 'decrypt')`.
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'Reflect'
  ) {
    const [target, key] = node.arguments;
    return (
      (target !== undefined && isCryptoTarget(target, crypto)) ||
      (key !== undefined &&
        ts.isStringLiteralLike(key) &&
        (DECIPHER_NAMES.has(key.text) || SUBTLE_NAMES.has(key.text)))
    );
  }
  if (
    ts.isPropertyAccessExpression(node) &&
    SUBTLE_NAMES.has(node.name.text) &&
    isSubtle(node.expression)
  ) {
    return true;
  }
  if (ts.isElementAccessExpression(node)) {
    const arg = node.argumentExpression;
    if (ts.isStringLiteralLike(arg)) {
      return DECIPHER_NAMES.has(arg.text) || SUBTLE_NAMES.has(arg.text);
    }
    return isCryptoTarget(node.expression, crypto);
  }
  return false;
}

/**
 * A property, index or destructuring named `unwrap` or `rewrap`. A call with no arguments is not
 * one (a key provider's take a wrapped key and a context): that is another library's `unwrap()`,
 * such as zod's.
 */
function unwrapUse(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) {
    const call = node.parent;
    const noArgumentCall =
      ts.isCallExpression(call) && call.expression === node && call.arguments.length === 0;
    return UNWRAP_NAMES.has(node.name.text) && !noArgumentCall;
  }
  if (ts.isElementAccessExpression(node)) {
    const arg = node.argumentExpression;
    return ts.isStringLiteralLike(arg) && UNWRAP_NAMES.has(arg.text);
  }
  if (ts.isBindingElement(node)) {
    const name = node.propertyName ?? node.name;
    return (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && UNWRAP_NAMES.has(name.text);
  }
  return false;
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
  const crypto = cryptoBindings(sf);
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
    }
    if (ts.isStringLiteralLike(node) && isKmsModule(node.text)) {
      add(node, 'vault/kms-import', `'${node.text}' is imported by packages/vault only`);
    }
    if (isDynamicLoad(node)) {
      add(node, 'vault/dynamic-load', 'a module name that is not a literal cannot be checked');
    }
    if (decipherUse(node, crypto)) {
      add(node, 'vault/decipher', 'decrypting happens inside packages/vault only (Vault.use)');
    } else if (unwrapUse(node)) {
      add(node, 'vault/key-unwrap', 'data keys are unwrapped inside packages/vault only');
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Every vault-boundary finding in `sources` (repo-relative paths), files inside the vault excepted. */
export function checkVaultBoundary(sources: readonly SourceFile[]): Finding[] {
  return sortFindings(
    sources
      .filter((s) => !s.path.startsWith(VAULT_DIR) && s.path !== CENSUS_FILE)
      .flatMap(findingsIn),
  );
}
