// The dead-settings census (QUALITY §4, "Dead settings"; ENGINEERING-LESSONS #5): every setting
// and feature flag in the registry is read by code, and no code reads a setting the registry lacks.
// Code is read through the TypeScript AST, never by regex.
//
// It fails closed: anything it cannot resolve is a finding, never a pass.
// - A setting is defined only in the registry (`SETTINGS` in packages/db/src/settings/registry.ts,
//   each entry `'key': defineSetting({...})`). `defineSetting` is named nowhere else outside the
//   settings module, and `SETTINGS` is used nowhere outside it (a default read straight from the
//   registry would ignore every change to the setting).
// - A read is a direct call `readSetting(ctx, '<key>')` or `readPlatformSetting(db, '<key>')`: two
//   arguments, no spread, the key a string literal. Any other mention of either function (an alias,
//   a property access, a reference, its name as a string) is a finding, except a plain named import
//   or, inside packages/db, a plain re-export.
// - Outside packages/db, nothing reaches the settings tables around those functions: no use of the
//   table objects, no string naming a table, and no namespace, star or dynamic import of
//   @platform/db (it would hide a read).
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const SETTINGS_REGISTRY_FILE = 'packages/db/src/settings/registry.ts';
const SETTINGS_DIR = 'packages/db/src/settings/';
const DB_PACKAGE = 'packages/db/';
const DB_MODULE = '@platform/db';
// This file names what it looks for, so its own code is not visited.
const CENSUS_FILE = 'packages/censuses/src/settings.ts';
const READERS = new Set(['readSetting', 'readPlatformSetting']);
const DEFINE = 'defineSetting';
const REGISTRY = 'SETTINGS';
const TABLE_OBJECTS = new Set(['platformSettings', 'businessSettings']);
const TABLE_TEXT = /\b(?:platform|business)_settings\b/i;

interface Site {
  file: string;
  line: number;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

// `(x)`, `x as T`, `x satisfies T`, `<T>x` and `x!` all evaluate to x.
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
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

/** `Object.freeze(x)` is x. */
function unfreeze(node: ts.Expression): ts.Expression {
  const inner = unwrap(node);
  if (
    ts.isCallExpression(inner) &&
    ts.isPropertyAccessExpression(inner.expression) &&
    ts.isIdentifier(inner.expression.expression) &&
    inner.expression.expression.text === 'Object' &&
    inner.expression.name.text === 'freeze' &&
    inner.arguments.length === 1 &&
    inner.arguments[0] !== undefined
  ) {
    return unwrap(inner.arguments[0]);
  }
  return inner;
}

/** A property name written out (`a`, `'a.b'`), or undefined for a computed one. */
function staticName(name: ts.PropertyName): string | undefined {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return undefined;
}

/** The text of a string literal, a template literal or a part of one; undefined otherwise. */
function literalText(node: ts.Node): string | undefined {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  ) {
    return node.text;
  }
  return undefined;
}

/** The module an import or export declaration names. */
function moduleOf(node: ts.Node): string | undefined {
  for (let current = node; !ts.isSourceFile(current); current = current.parent) {
    if (
      (ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) &&
      current.moduleSpecifier !== undefined &&
      ts.isStringLiteral(current.moduleSpecifier)
    ) {
      return current.moduleSpecifier.text;
    }
  }
  return undefined;
}

function isDefineCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === DEFINE
  );
}

/** A namespace import, a dynamic import or require, or an `export *` of @platform/db. */
function hidingImportOfDb(node: ts.Node): boolean {
  if (ts.isImportDeclaration(node) && moduleOf(node) === DB_MODULE) {
    const bindings = node.importClause?.namedBindings;
    return bindings !== undefined && ts.isNamespaceImport(bindings);
  }
  if (ts.isExportDeclaration(node) && moduleOf(node) === DB_MODULE) {
    return node.exportClause === undefined || ts.isNamespaceExport(node.exportClause);
  }
  if (ts.isImportEqualsDeclaration(node)) {
    const ref = node.moduleReference;
    return (
      ts.isExternalModuleReference(ref) &&
      ts.isStringLiteral(ref.expression) &&
      ref.expression.text === DB_MODULE
    );
  }
  if (ts.isCallExpression(node)) {
    const arg = node.arguments[0];
    const loads =
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require');
    return loads && mayNameDb(arg);
  }
  return false;
}

/** True unless a module specifier is written out and is not @platform/db's root. */
function mayNameDb(spec: ts.Expression | undefined): boolean {
  if (spec === undefined) return true;
  if (ts.isStringLiteral(spec) || ts.isNoSubstitutionTemplateLiteral(spec)) {
    return spec.text === DB_MODULE;
  }
  if (ts.isTemplateExpression(spec)) {
    // `${x}` or `@platform/${x}` could name it; `../messages/${locale}` cannot.
    const head = spec.head.text;
    return DB_MODULE.startsWith(head) || head.startsWith(DB_MODULE);
  }
  return true;
}

/**
 * True when `node` (a reader's name) is a plain named import: from @platform/db, or, inside
 * packages/db, from a relative module; or a plain re-export inside packages/db.
 */
function plainImportOrReExport(node: ts.Identifier, inDb: boolean): boolean {
  const parent = node.parent;
  if (ts.isImportSpecifier(parent) && parent.propertyName === undefined) {
    const from = moduleOf(parent);
    return from === DB_MODULE || (inDb && from !== undefined && from.startsWith('.'));
  }
  return ts.isExportSpecifier(parent) && parent.propertyName === undefined && inDb;
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/**
 * The census over `sources` (non-test code). Returns its findings, sorted; empty means every
 * registered setting is read and every read names a registered setting.
 */
export function checkDeadSettings(sources: SourceFile[]): Finding[] {
  const findings: Finding[] = [];
  const settings = new Map<string, Site>();
  const reads: (Site & { key: string })[] = [];
  // Set from inside the AST visitor, so a mutable record rather than a let the compiler narrows.
  const registry = { found: false };
  const registryCalls = new Set<ts.Node>();

  const finding = (file: string, line: number, rule: string, message: string) => {
    findings.push({ file, line, rule, message });
  };

  for (const source of sources) {
    if (source.path === CENSUS_FILE) continue;
    const sf = ts.createSourceFile(
      source.path,
      source.text,
      ts.ScriptTarget.Latest,
      true,
      scriptKind(source.path),
    );
    const at = (node: ts.Node) => lineOf(sf, node);
    const isRegistry = source.path === SETTINGS_REGISTRY_FILE;
    const inSettings = source.path.startsWith(SETTINGS_DIR);
    const inDb = source.path.startsWith(DB_PACKAGE);

    // The registry.
    if (isRegistry) {
      const visitRegistry = (node: ts.Node): void => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === REGISTRY &&
          node.initializer !== undefined
        ) {
          if (registry.found) {
            finding(
              source.path,
              at(node),
              'settings/unresolved-registry',
              'SETTINGS is declared twice',
            );
            return;
          }
          registry.found = true;
          const literal = unfreeze(node.initializer);
          if (!ts.isObjectLiteralExpression(literal)) {
            finding(
              source.path,
              at(node),
              'settings/unresolved-registry',
              'SETTINGS is not an object literal',
            );
            return;
          }
          for (const property of literal.properties) {
            const key = property.name === undefined ? undefined : staticName(property.name);
            const call = ts.isPropertyAssignment(property)
              ? unwrap(property.initializer)
              : undefined;
            if (key === undefined || call === undefined || !isDefineCall(call)) {
              finding(
                source.path,
                at(property),
                'settings/unresolved-registry',
                "a SETTINGS entry must be `'key': defineSetting({...})`",
              );
              continue;
            }
            registryCalls.add(call);
            settings.set(key, { file: source.path, line: at(property) });
          }
          return;
        }
        ts.forEachChild(node, visitRegistry);
      };
      visitRegistry(sf);
    }

    // Reader calls already counted (their callee identifier is not a stray reference).
    const readCallees = new Set<ts.Node>();

    const visit = (node: ts.Node): void => {
      // A setting defined anywhere but the registry.
      if (isDefineCall(node) && !registryCalls.has(node) && inSettings) {
        finding(
          source.path,
          at(node),
          'settings/defined-outside-registry',
          `settings are defined in ${SETTINGS_REGISTRY_FILE} (SETTINGS), nowhere else`,
        );
      }
      if (
        !inSettings &&
        ((ts.isIdentifier(node) && node.text === DEFINE) || literalText(node) === DEFINE)
      ) {
        finding(
          source.path,
          at(node),
          'settings/defined-outside-registry',
          `settings are defined in ${SETTINGS_REGISTRY_FILE} (SETTINGS), nowhere else`,
        );
      }

      // The registry used directly outside the settings module.
      if (
        !inSettings &&
        ((ts.isIdentifier(node) && node.text === REGISTRY) || literalText(node) === REGISTRY)
      ) {
        finding(
          source.path,
          at(node),
          'settings/registry-outside-settings',
          'read a setting with readSetting() or readPlatformSetting(), never from SETTINGS',
        );
      }

      if (!inSettings) {
        // Reads.
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          READERS.has(node.expression.text)
        ) {
          readCallees.add(node.expression);
          const keyArg = node.arguments[1];
          const key =
            node.arguments.length === 2 &&
            !node.arguments.some(ts.isSpreadElement) &&
            keyArg !== undefined &&
            (ts.isStringLiteral(keyArg) || ts.isNoSubstitutionTemplateLiteral(keyArg))
              ? keyArg.text
              : undefined;
          if (key === undefined) {
            finding(
              source.path,
              at(node),
              'settings/unresolved-read',
              `${node.expression.text}() takes two arguments and names its setting as a string literal`,
            );
          } else {
            reads.push({ file: source.path, line: at(node), key });
          }
        } else if (
          (ts.isIdentifier(node) && READERS.has(node.text) && !readCallees.has(node)) ||
          READERS.has(literalText(node) ?? '')
        ) {
          if (!(ts.isIdentifier(node) && plainImportOrReExport(node, inDb))) {
            finding(
              source.path,
              at(node),
              'settings/unresolved-read',
              'readSetting and readPlatformSetting are imported by name and called directly: no ' +
                'alias, no reference',
            );
          }
        }
      }

      if (!inDb) {
        if (hidingImportOfDb(node)) {
          finding(
            source.path,
            at(node),
            'settings/unresolved-read',
            `import names from ${DB_MODULE} one by one (no namespace, star or dynamic import)`,
          );
        }
        if (
          (ts.isIdentifier(node) && TABLE_OBJECTS.has(node.text)) ||
          TABLE_TEXT.test(literalText(node) ?? '')
        ) {
          finding(
            source.path,
            at(node),
            'settings/tables-outside-settings',
            'the settings tables are reached only through the settings functions of @platform/db',
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  if (!registry.found) {
    finding(
      SETTINGS_REGISTRY_FILE,
      1,
      'settings/unresolved-registry',
      'no SETTINGS registry found',
    );
  }
  for (const [key, site] of settings) {
    if (!reads.some((r) => r.key === key)) {
      finding(site.file, site.line, 'settings/unread', `${key} is defined but no code reads it`);
    }
  }
  for (const read of reads) {
    if (!settings.has(read.key)) {
      finding(read.file, read.line, 'settings/undefined', `${read.key} is not in the registry`);
    }
  }
  return sortFindings(findings);
}
