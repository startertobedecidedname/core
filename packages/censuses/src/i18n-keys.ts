// The i18n key census (QUALITY §4, "Literal UI strings"): every key the code uses exists in `en`,
// every key in `en` is used, and no other locale has a key that `en` lacks. Code is read through
// the TypeScript AST and catalogues through the TypeScript JSON parser, never by regex
// (ENGINEERING-LESSONS #19).
//
// The census fails closed: a translator is followed only while it stays a local `const` that is
// called directly (`t('key')`, `t.rich('key')`, ...). Any other use of a translator value (an alias,
// an argument, a property, an export, a non-const binding, an aliased factory import) is a finding,
// because the keys used through it could not be checked.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const SOURCE_LOCALE = 'en';
export const CATALOGUE_DIR = 'packages/i18n/messages';
export const I18N_ALLOWLIST_PATH = 'packages/censuses/allowlists/i18n-keys.json';

export interface CatalogueFile {
  /** Repo-relative POSIX path. */
  path: string;
  locale: string;
  namespace: string;
  text: string;
}

type ExceptionRule = 'i18n/dynamic-key' | 'i18n/dynamic-namespace' | 'i18n/unresolved-translator';
const EXCEPTION_RULES: readonly string[] = [
  'i18n/dynamic-key',
  'i18n/dynamic-namespace',
  'i18n/unresolved-translator',
];

/**
 * A reviewed exception. `match` is the trimmed text of the line the finding is on. For a dynamic
 * key or namespace, `keys` are the full keys the call can produce: they must be non-empty, they
 * count as used and they must exist in `en`. For an unresolved translator (such as the factory
 * wrapper itself), `keys` is empty.
 */
export interface I18nAllowEntry {
  file: string;
  rule: ExceptionRule;
  match: string;
  keys: string[];
  reason: string;
}

// Functions that return a translator, and where each takes its namespace.
type NamespaceSource = { kind: 'arg'; index: number } | { kind: 'option' };
const FACTORIES = new Map<string, NamespaceSource>([
  ['getTranslator', { kind: 'arg', index: 1 }],
  ['useTranslations', { kind: 'arg', index: 0 }],
  ['getTranslations', { kind: 'arg', index: 0 }],
  ['createTranslator', { kind: 'option' }],
  ['translatorFor', { kind: 'option' }],
]);
// Translator methods that take a message key as their first argument.
const KEY_METHODS = new Set(['rich', 'markup', 'has', 'raw']);
// Keys that would reach an object's prototype when a catalogue is merged or indexed.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** What a name in scope refers to: a translator for a namespace, an unknown one, or not one. */
type Binding =
  { kind: 'translator'; namespace: string } | { kind: 'unknown-namespace' } | { kind: 'other' };

interface KeyUse {
  key: string;
  file: string;
  line: number;
  /** `has` may probe for a key that is absent; `raw` may read a whole subtree. */
  method: 'call' | 'has' | 'raw' | 'rich' | 'markup';
}

interface Exception {
  file: string;
  line: number;
  rule: ExceptionRule;
  match: string;
  message: string;
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

// `await x`, `(x)`, `x as T`, `x satisfies T`, `<T>x` and `x!` all evaluate to x.
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAwaitExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function literalText(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;
  const inner = unwrap(node);
  if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) return inner.text;
  return undefined;
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

function isFactoryCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const name = calleeName(node);
  return name !== undefined && FACTORIES.has(name);
}

function namespaceOption(options: ts.ObjectLiteralExpression) {
  let nsNode: ts.Expression | undefined;
  let hasNamespace = false;
  let opaque = false;
  for (const prop of options.properties) {
    if (ts.isSpreadAssignment(prop)) opaque = true;
    const name =
      prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
        ? prop.name.text
        : undefined;
    if (name !== 'namespace') continue;
    hasNamespace = true;
    if (ts.isPropertyAssignment(prop)) nsNode = prop.initializer;
    else opaque = true; // shorthand `{ namespace }`: a variable, not a literal
  }
  // A spread may carry a namespace we cannot see, unless one is given explicitly.
  return { nsNode, hasNamespace, opaque: opaque && !hasNamespace };
}

function translatorBinding(call: ts.CallExpression): Binding {
  const name = calleeName(call);
  const source = name === undefined ? undefined : FACTORIES.get(name);
  if (!source) return { kind: 'other' };
  let nsNode: ts.Expression | undefined;
  let hasNamespace: boolean;
  let opaque = false;
  const arg = source.kind === 'arg' ? call.arguments[source.index] : call.arguments[0];
  if (arg && ts.isObjectLiteralExpression(unwrap(arg))) {
    // createTranslator({ namespace }) and getTranslations({ locale, namespace }).
    ({ nsNode, hasNamespace, opaque } = namespaceOption(unwrap(arg) as ts.ObjectLiteralExpression));
  } else if (source.kind === 'arg') {
    nsNode = arg;
    hasNamespace = arg !== undefined;
  } else {
    opaque = arg !== undefined;
    hasNamespace = false;
  }
  if (opaque) return { kind: 'unknown-namespace' };
  if (!hasNamespace) return { kind: 'translator', namespace: '' };
  const namespace = literalText(nsNode);
  return namespace === undefined
    ? { kind: 'unknown-namespace' }
    : { kind: 'translator', namespace };
}

/**
 * A factory call is followed only when its value goes straight into a local, unexported
 * `const name = …` declaration (through `await`, parentheses and type assertions).
 */
function boundDeclaration(call: ts.CallExpression): ts.VariableDeclaration | undefined {
  let node: ts.Node = call;
  while (
    ts.isAwaitExpression(node.parent) ||
    ts.isParenthesizedExpression(node.parent) ||
    ts.isAsExpression(node.parent) ||
    ts.isSatisfiesExpression(node.parent) ||
    ts.isTypeAssertionExpression(node.parent) ||
    ts.isNonNullExpression(node.parent)
  ) {
    node = node.parent;
  }
  const decl = node.parent;
  if (!ts.isVariableDeclaration(decl) || decl.initializer !== node) return undefined;
  if (!ts.isIdentifier(decl.name)) return undefined;
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) {
    return undefined;
  }
  const statement = list.parent;
  if (!ts.isVariableStatement(statement)) return undefined;
  const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  return exported ? undefined : decl;
}

/** Names declared directly in a scope, mapped to what they are. */
function declarationsOf(node: ts.Node): Map<string, Binding> {
  const scope = new Map<string, Binding>();
  const declareName = (name: ts.BindingName, binding: Binding) => {
    if (ts.isIdentifier(name)) {
      scope.set(name.text, binding);
    } else {
      for (const element of name.elements) {
        if (!ts.isOmittedExpression(element)) declareName(element.name, { kind: 'other' });
      }
    }
  };
  const declareList = (list: ts.VariableDeclarationList) => {
    for (const decl of list.declarations) {
      const init = decl.initializer ? unwrap(decl.initializer) : undefined;
      const bound = init && isFactoryCall(init) && boundDeclaration(init) === decl;
      declareName(decl.name, bound ? translatorBinding(init) : { kind: 'other' });
    }
  };
  if (ts.isFunctionLike(node)) {
    for (const param of node.parameters) declareName(param.name, { kind: 'other' });
  }
  if (ts.isCatchClause(node) && node.variableDeclaration) {
    declareName(node.variableDeclaration.name, { kind: 'other' });
  }
  if (
    (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) &&
    node.initializer &&
    ts.isVariableDeclarationList(node.initializer)
  ) {
    declareList(node.initializer);
  }
  // The case clauses of a switch share one scope: the case block.
  const statements =
    ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node)
      ? node.statements
      : ts.isCaseBlock(node)
        ? node.clauses.flatMap((clause) => [...clause.statements])
        : undefined;
  for (const statement of statements ?? []) {
    if (ts.isVariableStatement(statement)) {
      declareList(statement.declarationList);
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      scope.set(statement.name.text, { kind: 'other' });
    }
  }
  return scope;
}

/** True when an identifier is a name being declared or a property name, not a read of a value. */
function isNotAReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isShorthandPropertyAssignment(p)) return false; // `{ t }` reads t
  if (ts.isExportSpecifier(p)) {
    // `export { t }` and `export { t as u }` read the local t; a re-export `from` does not.
    const local = p.propertyName ?? p.name;
    return p.parent.parent.moduleSpecifier !== undefined || local !== id;
  }
  return (
    (ts.isPropertyAccessExpression(p) && p.name === id) ||
    (ts.isQualifiedName(p) && p.right === id) ||
    (ts.isPropertyAssignment(p) && p.name === id) ||
    (ts.isJsxAttribute(p) && p.name === id) ||
    (ts.isBindingElement(p) && p.propertyName === id) ||
    ts.isImportSpecifier(p) ||
    ts.isImportClause(p) ||
    ts.isNamespaceImport(p) ||
    ts.isTypeQueryNode(p) ||
    ts.isTypeReferenceNode(p) ||
    ts.isLabeledStatement(p) ||
    ts.isBreakOrContinueStatement(p) ||
    // The name of a declaration (variable, parameter, function, class, member, binding element).
    (p as { name?: unknown }).name === id
  );
}

/**
 * True when an identifier that names a translator factory is used in a way the census follows:
 * a direct call (`getTranslator(…)`, `i18n.getTranslator(…)`), an import or re-export under the
 * same name, an unrenamed destructuring (`const { getTranslator } = await import(…)`), the
 * factory's own declaration, or a type position. Anything else (a value read, a property read
 * that is not called, an object key, a renaming) hands out the factory where the census cannot
 * follow it. Renamed imports and exports are reported separately.
 */
/** True for a qualified name that is the target of `import gt = i18n.getTranslator`, an alias. */
function inImportEquals(name: ts.QualifiedName): boolean {
  let node: ts.Node = name;
  while (ts.isQualifiedName(node.parent)) node = node.parent;
  return ts.isImportEqualsDeclaration(node.parent);
}

function isPlainFactoryUse(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isCallExpression(p) && p.expression === id) return true;
  if (ts.isPropertyAccessExpression(p) && p.name === id) {
    return ts.isCallExpression(p.parent) && p.parent.expression === p;
  }
  if (ts.isBindingElement(p)) {
    return p.propertyName === undefined || (ts.isIdentifier(p.name) && p.name.text === id.text);
  }
  return (
    ts.isImportSpecifier(p) ||
    ts.isExportSpecifier(p) ||
    ts.isImportClause(p) ||
    ts.isNamespaceImport(p) ||
    (ts.isFunctionDeclaration(p) && p.name === id) ||
    (ts.isVariableDeclaration(p) && p.name === id) ||
    ts.isTypeQueryNode(p) ||
    ts.isTypeReferenceNode(p) ||
    (ts.isQualifiedName(p) && !inImportEquals(p))
  );
}

function scanFile(file: SourceFile, uses: KeyUse[], exceptions: Exception[]) {
  const sf = ts.createSourceFile(
    file.path,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(file.path),
  );
  const lines = file.text.split(/\r?\n/);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const report = (node: ts.Node, rule: ExceptionRule, message: string) => {
    const line = lineOf(node);
    exceptions.push({
      file: file.path,
      line,
      rule,
      match: (lines[line - 1] ?? '').trim(),
      message,
    });
  };

  const resolve = (scopes: Map<string, Binding>[], name: string): Binding | undefined => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const binding = scopes[i]?.get(name);
      if (binding) return binding;
    }
    return undefined;
  };

  // A direct, checkable call through a translator: t('key') or t.rich('key') and friends.
  const directCall = (
    id: ts.Identifier,
  ): { call: ts.CallExpression; method: KeyUse['method'] } | undefined => {
    const p = id.parent;
    if (ts.isCallExpression(p) && p.expression === id) return { call: p, method: 'call' };
    if (
      ts.isPropertyAccessExpression(p) &&
      p.expression === id &&
      KEY_METHODS.has(p.name.text) &&
      ts.isCallExpression(p.parent) &&
      p.parent.expression === p
    ) {
      return { call: p.parent, method: p.name.text as KeyUse['method'] };
    }
    return undefined;
  };

  const onIdentifier = (id: ts.Identifier, scopes: Map<string, Binding>[]) => {
    if (FACTORIES.has(id.text) && !isPlainFactoryUse(id)) {
      report(
        id,
        'i18n/unresolved-translator',
        `translator factory "${id.text}" is reached other than by a direct call (as a value, a property, or renamed), so the translators it makes cannot be checked`,
      );
      return;
    }
    if (isNotAReference(id)) return;
    const binding = resolve(scopes, id.text);
    if (binding && binding.kind !== 'other') {
      const direct = directCall(id);
      if (!direct) {
        report(
          id,
          'i18n/unresolved-translator',
          `translator "${id.text}" is used other than by a direct t('key') call (alias, argument, property, export…), so the keys used through it cannot be checked`,
        );
        return;
      }
      if (binding.kind === 'unknown-namespace') {
        report(
          direct.call,
          'i18n/dynamic-namespace',
          'the translator namespace is not a string literal, so the census cannot check its keys; use a literal namespace or allow-list the call with the keys it can produce',
        );
        return;
      }
      const key = literalText(direct.call.arguments[0]);
      if (key === undefined) {
        report(
          direct.call,
          'i18n/dynamic-key',
          'the message key is not a string literal, so the census cannot check it; use a literal key or allow-list the call with the keys it can produce',
        );
        return;
      }
      const full = binding.namespace === '' ? key : `${binding.namespace}.${key}`;
      uses.push({ key: full, file: file.path, line: lineOf(direct.call), method: direct.method });
      return;
    }
  };

  const visit = (node: ts.Node, scopes: Map<string, Binding>[]) => {
    const opensScope =
      ts.isSourceFile(node) ||
      ts.isBlock(node) ||
      ts.isModuleBlock(node) ||
      ts.isFunctionLike(node) ||
      ts.isCatchClause(node) ||
      ts.isCaseBlock(node) ||
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node);
    const inner = opensScope ? [...scopes, declarationsOf(node)] : scopes;

    if (isFactoryCall(node) && !boundDeclaration(node)) {
      report(
        node,
        'i18n/unresolved-translator',
        'a translator must be bound to a local, unexported const and called directly, so its keys can be checked',
      );
    }
    // `i18n['getTranslator']` and `const { ['getTranslator']: g } = i18n`.
    if (ts.isElementAccessExpression(node) || ts.isComputedPropertyName(node)) {
      const name = literalText(
        ts.isElementAccessExpression(node) ? node.argumentExpression : node.expression,
      );
      if (name !== undefined && FACTORIES.has(name)) {
        report(
          node,
          'i18n/unresolved-translator',
          `translator factory "${name}" is reached by a computed name; call it directly`,
        );
      }
    }
    if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) {
      const imported = (node.propertyName ?? node.name).text;
      if (FACTORIES.has(imported) && node.name.text !== imported) {
        report(node, 'i18n/unresolved-translator', `translator factory "${imported}" is renamed`);
      }
    }
    if (ts.isIdentifier(node)) onIdentifier(node, inner);
    ts.forEachChild(node, (child) => {
      visit(child, inner);
    });
  };
  visit(sf, []);
}

interface CatalogueKeys {
  /** Full key (`namespace.path`) → line in the catalogue file. */
  leaves: Map<string, number>;
  /** Every subtree prefix (`namespace.group`), for `raw` reads. */
  groups: Set<string>;
}

function emptyKeys(): CatalogueKeys {
  return { leaves: new Map<string, number>(), groups: new Set<string>() };
}

function readCatalogue(file: CatalogueFile, findings: Finding[]): CatalogueKeys {
  const keys = emptyKeys();
  keys.groups.add(file.namespace);
  const invalid = (line: number, message: string) => {
    findings.push({ file: file.path, line, rule: 'i18n/invalid-catalogue', message });
  };
  const json = ts.parseJsonText(file.path, file.text);
  const diagnostics = (json as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics;
  const root = json.statements[0]?.expression;
  if ((diagnostics && diagnostics.length > 0) || !root || !ts.isObjectLiteralExpression(root)) {
    invalid(1, 'the catalogue is not a JSON object');
    return keys;
  }
  const lineOf = (node: ts.Node) =>
    json.getLineAndCharacterOfPosition(node.getStart(json)).line + 1;
  const walk = (obj: ts.ObjectLiteralExpression, prefix: string) => {
    const seen = new Set<string>();
    for (const prop of obj.properties) {
      const line = lineOf(prop);
      if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteral(prop.name)) {
        invalid(line, 'expected a "key": value pair');
        continue;
      }
      const name = prop.name.text;
      if (name === '' || name.includes('.') || UNSAFE_KEYS.has(name)) {
        invalid(line, `key "${name}" is empty, contains a dot or is reserved`);
        continue;
      }
      if (seen.has(name)) invalid(line, `duplicate key "${name}"`);
      seen.add(name);
      const key = `${prefix}.${name}`;
      if (ts.isStringLiteral(prop.initializer)) {
        keys.leaves.set(key, line);
      } else if (ts.isObjectLiteralExpression(prop.initializer)) {
        keys.groups.add(key);
        walk(prop.initializer, key);
      } else {
        invalid(line, `"${key}" must be a message string or a nested object`);
      }
    }
  };
  walk(root, file.namespace);
  return keys;
}

export interface I18nCensusInput {
  sources: SourceFile[];
  catalogues: CatalogueFile[];
  allowlist: I18nAllowEntry[];
}

export function checkI18nKeys(input: I18nCensusInput): Finding[] {
  const findings: Finding[] = [];
  const uses: KeyUse[] = [];
  const exceptions: Exception[] = [];
  for (const file of input.sources) scanFile(file, uses, exceptions);

  const byLocale = new Map<string, CatalogueKeys>();
  for (const cat of input.catalogues) {
    const keys = readCatalogue(cat, findings);
    const merged = byLocale.get(cat.locale) ?? emptyKeys();
    for (const [k, v] of keys.leaves) merged.leaves.set(k, v);
    for (const g of keys.groups) merged.groups.add(g);
    byLocale.set(cat.locale, merged);
  }
  const source = byLocale.get(SOURCE_LOCALE) ?? emptyKeys();
  const fileOf = (locale: string, key: string) =>
    `${CATALOGUE_DIR}/${locale}/${key.split('.')[0] ?? ''}.json`;

  // Every exception needs an allow-list entry; every entry must match one (no stale entries).
  const usedEntries = new Set<I18nAllowEntry>();
  for (const x of exceptions) {
    const entry = input.allowlist.find(
      (e) => e.file === x.file && e.rule === x.rule && e.match === x.match,
    );
    if (entry) {
      usedEntries.add(entry);
      continue;
    }
    findings.push({ file: x.file, line: x.line, rule: x.rule, message: x.message });
  }
  const used = new Set(uses.map((u) => u.key));
  input.allowlist.forEach((entry, index) => {
    const line = index + 1;
    const where = `${entry.file} (${entry.rule}: ${entry.match})`;
    if (!usedEntries.has(entry)) {
      findings.push({
        file: I18N_ALLOWLIST_PATH,
        line,
        rule: 'i18n/stale-allowlist',
        message: `entry for ${where} matches nothing`,
      });
    }
    const needsKeys = entry.rule !== 'i18n/unresolved-translator';
    if (needsKeys !== entry.keys.length > 0 || entry.reason.trim() === '') {
      findings.push({
        file: I18N_ALLOWLIST_PATH,
        line,
        rule: 'i18n/invalid-allowlist',
        message: needsKeys
          ? `entry for ${where} must list the keys the call can produce, and a reason`
          : `entry for ${where} must have no keys, and a reason`,
      });
    }
    for (const key of entry.keys) {
      used.add(key);
      if (!source.leaves.has(key)) {
        findings.push({
          file: I18N_ALLOWLIST_PATH,
          line,
          rule: 'i18n/missing-key',
          message: `allow-listed key "${key}" is not in ${SOURCE_LOCALE}`,
        });
      }
    }
  });

  // Every key used exists in en.
  for (const use of uses) {
    const exists =
      source.leaves.has(use.key) || (use.method === 'raw' && source.groups.has(use.key));
    if (!exists && use.method !== 'has') {
      findings.push({
        file: use.file,
        line: use.line,
        rule: 'i18n/missing-key',
        message: `"${use.key}" is not in ${SOURCE_LOCALE} (${fileOf(SOURCE_LOCALE, use.key)})`,
      });
    }
  }

  // Every en key is used (a raw read of a group uses everything under it).
  const rawGroups = uses.filter((u) => u.method === 'raw').map((u) => `${u.key}.`);
  for (const [key, line] of source.leaves) {
    if (used.has(key) || rawGroups.some((g) => key.startsWith(g))) continue;
    findings.push({
      file: fileOf(SOURCE_LOCALE, key),
      line,
      rule: 'i18n/unused-key',
      message: `"${key}" is not used by any code; remove it or use it`,
    });
  }

  // No other locale has a key that en lacks.
  for (const [locale, keys] of byLocale) {
    if (locale === SOURCE_LOCALE) continue;
    for (const [key, line] of keys.leaves) {
      if (source.leaves.has(key)) continue;
      findings.push({
        file: fileOf(locale, key),
        line,
        rule: 'i18n/extra-key',
        message: `"${key}" is in ${locale} but not in ${SOURCE_LOCALE}`,
      });
    }
  }

  return sortFindings(findings);
}

/**
 * The catalogues on disk: `packages/i18n/messages/<locale>/<namespace>.json`. Anything that is
 * not a locale directory or a JSON file (such as editor or OS metadata) is skipped.
 */
export function loadRepoCatalogues(root: string): CatalogueFile[] {
  const dir = path.join(root, CATALOGUE_DIR);
  const out: CatalogueFile[] = [];
  for (const locale of readdirSync(dir).sort()) {
    const localeDir = path.join(dir, locale);
    if (locale.startsWith('.') || !statSync(localeDir).isDirectory()) continue;
    for (const file of readdirSync(localeDir).sort()) {
      if (!file.endsWith('.json') || !statSync(path.join(localeDir, file)).isFile()) continue;
      out.push({
        path: `${CATALOGUE_DIR}/${locale}/${file}`,
        locale,
        namespace: file.slice(0, -'.json'.length),
        text: readFileSync(path.join(localeDir, file), 'utf8'),
      });
    }
  }
  return out;
}

/** The reviewed allow-list. The census itself checks each entry's keys and reason. */
export function loadI18nAllowlist(root: string): I18nAllowEntry[] {
  const data: unknown = JSON.parse(readFileSync(path.join(root, I18N_ALLOWLIST_PATH), 'utf8'));
  if (!Array.isArray(data)) throw new Error(`${I18N_ALLOWLIST_PATH} must be a JSON array`);
  return data.map((raw: unknown, i) => {
    const e = raw as Partial<I18nAllowEntry>;
    const ok =
      typeof e.file === 'string' &&
      typeof e.rule === 'string' &&
      EXCEPTION_RULES.includes(e.rule) &&
      typeof e.match === 'string' &&
      Array.isArray(e.keys) &&
      e.keys.every((k) => typeof k === 'string') &&
      typeof e.reason === 'string';
    if (!ok) {
      throw new Error(
        `${I18N_ALLOWLIST_PATH} entry ${String(i + 1)} needs file, rule, match, keys and a reason`,
      );
    }
    return e as I18nAllowEntry;
  });
}
