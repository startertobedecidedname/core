// The i18n key census (QUALITY §4, "Literal UI strings"): every key the code uses exists in `en`,
// every key in `en` is used, and no other locale has a key that `en` lacks. Code is read through
// the TypeScript AST and catalogues through the TypeScript JSON parser, never by regex
// (ENGINEERING-LESSONS #19).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

/**
 * A reviewed exception for a translator call whose key or namespace is not a literal. `match` is
 * the trimmed text of the line with the call; `keys` are the full keys the call can produce, which
 * then count as used and must exist in `en`.
 */
export interface I18nAllowEntry {
  file: string;
  rule: 'i18n/dynamic-key' | 'i18n/dynamic-namespace';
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

interface DynamicUse {
  file: string;
  line: number;
  rule: I18nAllowEntry['rule'];
  match: string;
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function literalText(node: ts.Node | undefined): string | undefined {
  if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return undefined;
}

// `await x`, `(x)`, `x as T`, `x satisfies T` and `x!` all evaluate to x.
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    if (
      ts.isAwaitExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current)
    ) {
      current = current.expression;
    } else {
      return current;
    }
  }
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

function bindingFor(initializer: ts.Expression | undefined): Binding {
  if (!initializer) return { kind: 'other' };
  const expr = unwrap(initializer);
  if (!ts.isCallExpression(expr)) return { kind: 'other' };
  const name = calleeName(expr);
  const source = name === undefined ? undefined : FACTORIES.get(name);
  if (!source) return { kind: 'other' };

  let nsNode: ts.Expression | undefined;
  let hasNamespace = true;
  let opaque = false;
  const arg = source.kind === 'arg' ? expr.arguments[source.index] : expr.arguments[0];
  if (source.kind === 'arg' && arg && ts.isObjectLiteralExpression(arg)) {
    // getTranslations({ locale, namespace }) takes its namespace as an option.
    ({ nsNode, hasNamespace, opaque } = namespaceOption(arg));
  } else if (source.kind === 'arg') {
    nsNode = arg;
    hasNamespace = arg !== undefined;
  } else if (arg && ts.isObjectLiteralExpression(arg)) {
    ({ nsNode, hasNamespace, opaque } = namespaceOption(arg));
  } else {
    opaque = true;
  }

  if (opaque) return { kind: 'unknown-namespace' };
  if (!hasNamespace) return { kind: 'translator', namespace: '' };
  const namespace = literalText(nsNode);
  return namespace === undefined
    ? { kind: 'unknown-namespace' }
    : { kind: 'translator', namespace };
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
  // A spread may carry a namespace we cannot see, unless one is given explicitly after it.
  return { nsNode, hasNamespace, opaque: opaque && !hasNamespace };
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
  if (ts.isFunctionLike(node)) {
    for (const param of node.parameters) declareName(param.name, { kind: 'other' });
  }
  const statements =
    ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node)
      ? node.statements
      : undefined;
  for (const statement of statements ?? []) {
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        declareName(
          decl.name,
          ts.isIdentifier(decl.name) ? bindingFor(decl.initializer) : { kind: 'other' },
        );
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      scope.set(statement.name.text, { kind: 'other' });
    }
  }
  return scope;
}

function scanFile(file: SourceFile, uses: KeyUse[], dynamic: DynamicUse[]) {
  const sf = ts.createSourceFile(
    file.path,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(file.path),
  );
  const lines = file.text.split(/\r?\n/);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const resolve = (scopes: Map<string, Binding>[], name: string): Binding | undefined => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const binding = scopes[i]?.get(name);
      if (binding) return binding;
    }
    return undefined;
  };

  const onCall = (call: ts.CallExpression, scopes: Map<string, Binding>[]) => {
    let target: ts.Identifier | undefined;
    let method: KeyUse['method'] = 'call';
    if (ts.isIdentifier(call.expression)) {
      target = call.expression;
    } else if (
      ts.isPropertyAccessExpression(call.expression) &&
      ts.isIdentifier(call.expression.expression) &&
      KEY_METHODS.has(call.expression.name.text)
    ) {
      target = call.expression.expression;
      method = call.expression.name.text as KeyUse['method'];
    }
    if (!target) return;
    const binding = resolve(scopes, target.text);
    if (!binding || binding.kind === 'other') return;
    const line = lineOf(call);
    const match = (lines[line - 1] ?? '').trim();
    if (binding.kind === 'unknown-namespace') {
      dynamic.push({ file: file.path, line, rule: 'i18n/dynamic-namespace', match });
      return;
    }
    const key = literalText(call.arguments[0]);
    if (key === undefined) {
      dynamic.push({ file: file.path, line, rule: 'i18n/dynamic-key', match });
      return;
    }
    const full = binding.namespace === '' ? key : `${binding.namespace}.${key}`;
    uses.push({ key: full, file: file.path, line, method });
  };

  const visit = (node: ts.Node, scopes: Map<string, Binding>[]) => {
    const opensScope =
      ts.isSourceFile(node) ||
      ts.isBlock(node) ||
      ts.isModuleBlock(node) ||
      ts.isFunctionLike(node);
    const inner = opensScope ? [...scopes, declarationsOf(node)] : scopes;
    if (ts.isCallExpression(node)) onCall(node, inner);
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
  const leaves = new Map<string, number>();
  const groups = new Set<string>([file.namespace]);
  const invalid = (line: number, message: string) => {
    findings.push({ file: file.path, line, rule: 'i18n/invalid-catalogue', message });
  };
  const json = ts.parseJsonText(file.path, file.text);
  const diagnostics = (json as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics;
  const root = json.statements[0]?.expression;
  if ((diagnostics && diagnostics.length > 0) || !root || !ts.isObjectLiteralExpression(root)) {
    invalid(1, 'the catalogue is not a JSON object');
    return { leaves, groups };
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
      if (name === '' || name.includes('.')) {
        invalid(line, `key "${name}" is empty or contains a dot`);
        continue;
      }
      if (seen.has(name)) invalid(line, `duplicate key "${name}"`);
      seen.add(name);
      const key = `${prefix}.${name}`;
      if (ts.isStringLiteral(prop.initializer)) {
        leaves.set(key, line);
      } else if (ts.isObjectLiteralExpression(prop.initializer)) {
        groups.add(key);
        walk(prop.initializer, key);
      } else {
        invalid(line, `"${key}" must be a message string or a nested object`);
      }
    }
  };
  walk(root, file.namespace);
  return { leaves, groups };
}

export interface I18nCensusInput {
  sources: SourceFile[];
  catalogues: CatalogueFile[];
  allowlist: I18nAllowEntry[];
}

export function checkI18nKeys(input: I18nCensusInput): Finding[] {
  const findings: Finding[] = [];
  const uses: KeyUse[] = [];
  const dynamic: DynamicUse[] = [];
  for (const file of input.sources) scanFile(file, uses, dynamic);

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

  // Dynamic calls: each needs an allow-list entry; each entry must match a call (no stale ones).
  const usedEntries = new Set<I18nAllowEntry>();
  for (const d of dynamic) {
    const entry = input.allowlist.find(
      (e) => e.file === d.file && e.rule === d.rule && e.match === d.match,
    );
    if (entry) {
      usedEntries.add(entry);
      continue;
    }
    findings.push({
      file: d.file,
      line: d.line,
      rule: d.rule,
      message:
        d.rule === 'i18n/dynamic-key'
          ? 'the message key is not a string literal, so the census cannot check it; use a literal key or allow-list the call with the keys it can produce'
          : 'the translator namespace is not a string literal, so the census cannot check its keys; use a literal namespace or allow-list the call',
    });
  }
  const used = new Set(uses.map((u) => u.key));
  input.allowlist.forEach((entry, index) => {
    const line = index + 1;
    if (!usedEntries.has(entry)) {
      findings.push({
        file: I18N_ALLOWLIST_PATH,
        line,
        rule: 'i18n/stale-allowlist',
        message: `entry for ${entry.file} (${entry.rule}: ${entry.match}) matches no call`,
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

/** The catalogues on disk: `packages/i18n/messages/<locale>/<namespace>.json`. */
export function loadRepoCatalogues(root: string): CatalogueFile[] {
  const dir = path.join(root, CATALOGUE_DIR);
  const out: CatalogueFile[] = [];
  for (const locale of readdirSync(dir).sort()) {
    for (const file of readdirSync(path.join(dir, locale)).sort()) {
      if (!file.endsWith('.json')) continue;
      out.push({
        path: `${CATALOGUE_DIR}/${locale}/${file}`,
        locale,
        namespace: file.slice(0, -'.json'.length),
        text: readFileSync(path.join(dir, locale, file), 'utf8'),
      });
    }
  }
  return out;
}

/** The reviewed allow-list. Every entry needs a reason and the keys its call can produce. */
export function loadI18nAllowlist(root: string): I18nAllowEntry[] {
  const file = path.join(root, I18N_ALLOWLIST_PATH);
  if (!existsSync(file)) throw new Error(`${I18N_ALLOWLIST_PATH} is missing`);
  const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(data)) throw new Error(`${I18N_ALLOWLIST_PATH} must be a JSON array`);
  return data.map((raw: unknown, i) => {
    const e = raw as Partial<I18nAllowEntry>;
    const ok =
      typeof e.file === 'string' &&
      (e.rule === 'i18n/dynamic-key' || e.rule === 'i18n/dynamic-namespace') &&
      typeof e.match === 'string' &&
      Array.isArray(e.keys) &&
      e.keys.every((k) => typeof k === 'string') &&
      typeof e.reason === 'string' &&
      e.reason.trim() !== '';
    if (!ok) {
      throw new Error(
        `${I18N_ALLOWLIST_PATH} entry ${String(i + 1)} needs file, rule, match, keys and a reason`,
      );
    }
    return e as I18nAllowEntry;
  });
}
