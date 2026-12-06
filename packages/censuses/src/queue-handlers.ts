// The queue-handler census (QUALITY §4, "Queue handlers"; ARCHITECTURE §11): every queue in the
// registry has a producer and a handler, and nothing produces or handles a queue the registry lacks.
// Code is read through the TypeScript AST, never by regex.
//
// It fails closed: anything it cannot resolve is a finding, never a pass.
// - A queue is defined only in the registry (`QUEUES` in packages/jobs/src/queues.ts, each entry
//   `key: defineQueue('name', ...)`). `defineQueue` is named nowhere else, and no other binding is
//   called QUEUES (only `import { QUEUES } from '@platform/jobs'`).
// - A producer is a direct call `enqueueJob(ctx, QUEUES.<key>, payload, options)`: four arguments,
//   no spread; or an entry of `SCHEDULES` in packages/jobs/src/schedules.ts,
//   `{ queue: QUEUES.<key>, ... }`. Outside packages/jobs, `enqueueJob` appears only as such a call
//   or a plain named import; any alias, re-export, property access, string or other reference is
//   a finding, and so is a namespace or dynamic import of @platform/jobs (it would hide one).
// - The handler map is the object literal in apps/worker/src/handlers.ts, declared
//   `satisfies Handlers` or typed `: Handlers`. There is one; `as Handlers` is a finding anywhere.
// - Nothing outside packages/jobs reaches the queue machinery around the registry: no string
//   naming pg-boss, and (outside packages/jobs and packages/db) no SQL text naming the pgboss
//   schema or job_outbox, and no use of the jobOutbox table object. Only packages/jobs may depend
//   on pg-boss (checkPgBossManifests).
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const QUEUE_REGISTRY_FILE = 'packages/jobs/src/queues.ts';
export const SCHEDULES_FILE = 'packages/jobs/src/schedules.ts';
export const HANDLERS_FILE = 'apps/worker/src/handlers.ts';
const JOBS_PACKAGE = 'packages/jobs/';
const JOBS_MANIFEST = 'packages/jobs/package.json';
const DB_PACKAGE = 'packages/db/';
const JOBS_MODULE = '@platform/jobs';
// This file names what it looks for, so its own code is not visited.
const CENSUS_FILE = 'packages/censuses/src/queue-handlers.ts';
const ENQUEUE = 'enqueueJob';
// Where enqueueJob is defined and exported. Everywhere else, the jobs package included, a call
// must name its queue as QUEUES.<key>, so no helper can pass a hand-built queue through.
const ENQUEUE_HOME = new Set(['packages/jobs/src/producer.ts', 'packages/jobs/src/index.ts']);

const PG_BOSS_TEXT = /pg-boss/i;
const JOBS_SQL_TEXT = /\bpgboss\b|job_outbox/i;

interface Site {
  file: string;
  line: number;
}

interface Use extends Site {
  key: string;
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

/** The key in `QUEUES.<key>` or `QUEUES['<key>']`, or undefined for anything else. */
function registryKey(node: ts.Expression | undefined): string | undefined {
  if (node === undefined) return undefined;
  const inner = unwrap(node);
  if (
    ts.isPropertyAccessExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    inner.expression.text === 'QUEUES'
  ) {
    return inner.name.text;
  }
  if (
    ts.isElementAccessExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    inner.expression.text === 'QUEUES' &&
    ts.isStringLiteral(inner.argumentExpression)
  ) {
    return inner.argumentExpression.text;
  }
  return undefined;
}

function isHandlersType(type: ts.TypeNode | undefined): boolean {
  return (
    type !== undefined &&
    ts.isTypeReferenceNode(type) &&
    ts.isIdentifier(type.typeName) &&
    type.typeName.text === 'Handlers'
  );
}

function isDefineQueueCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'defineQueue'
  );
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

/** The module a declaration names, if it is an import, export or import-equals of one. */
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

/** True when `node` is the name a declaration binds (a variable, parameter, import, ...). */
function isBindingName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return parent.name === node;
  return (
    (ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isImportClause(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isImportEqualsDeclaration(parent)) &&
    parent.name === node
  );
}

/** A namespace import, a dynamic import or require, or an `export *` of @platform/jobs. */
function hidingImportOfJobs(node: ts.Node): boolean {
  if (ts.isImportDeclaration(node) && moduleOf(node) === JOBS_MODULE) {
    const bindings = node.importClause?.namedBindings;
    return bindings !== undefined && ts.isNamespaceImport(bindings);
  }
  if (ts.isExportDeclaration(node) && moduleOf(node) === JOBS_MODULE) {
    return node.exportClause === undefined || ts.isNamespaceExport(node.exportClause);
  }
  if (ts.isImportEqualsDeclaration(node)) {
    const ref = node.moduleReference;
    return (
      ts.isExternalModuleReference(ref) &&
      ts.isStringLiteral(ref.expression) &&
      ref.expression.text === JOBS_MODULE
    );
  }
  if (ts.isCallExpression(node)) {
    const arg = node.arguments[0];
    const loads =
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require');
    return loads && arg !== undefined && literalText(arg)?.startsWith(JOBS_MODULE) === true;
  }
  return false;
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/**
 * The census over `sources` (non-test code). Returns its findings, sorted; empty means every queue
 * is produced and handled.
 */
export function checkQueueHandlers(sources: SourceFile[]): Finding[] {
  const findings: Finding[] = [];
  const queues = new Map<string, Site & { name: string }>();
  const producers: Use[] = [];
  const handlers: Use[] = [];
  const handlerMaps: Site[] = [];
  // Set from inside the AST visitor, so a mutable record rather than a let the compiler narrows.
  const registry = { found: false };
  const registryCalls = new Set<ts.Node>();

  const finding = (file: string, line: number, rule: string, message: string) => {
    findings.push({ file, line, rule, message });
  };

  for (const source of sources) {
    const sf = ts.createSourceFile(
      source.path,
      source.text,
      ts.ScriptTarget.Latest,
      true,
      scriptKind(source.path),
    );
    const at = (node: ts.Node) => lineOf(sf, node);
    const inJobs = source.path.startsWith(JOBS_PACKAGE);
    const inDb = source.path.startsWith(DB_PACKAGE);
    const isRegistry = source.path === QUEUE_REGISTRY_FILE;
    const isCensus = source.path === CENSUS_FILE;

    // The registry.
    if (isRegistry) {
      const visitRegistry = (node: ts.Node): void => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === 'QUEUES' &&
          node.initializer !== undefined
        ) {
          registry.found = true;
          const literal = unfreeze(node.initializer);
          if (!ts.isObjectLiteralExpression(literal)) {
            finding(
              source.path,
              at(node),
              'queues/unresolved-registry',
              'QUEUES is not an object literal',
            );
            return;
          }
          for (const property of literal.properties) {
            const key = property.name === undefined ? undefined : staticName(property.name);
            const call = ts.isPropertyAssignment(property)
              ? unwrap(property.initializer)
              : undefined;
            const name =
              call !== undefined && isDefineQueueCall(call) && call.arguments[0] !== undefined
                ? ts.isStringLiteral(call.arguments[0])
                  ? call.arguments[0].text
                  : undefined
                : undefined;
            if (key === undefined || call === undefined || name === undefined) {
              finding(
                source.path,
                at(property),
                'queues/unresolved-registry',
                "a QUEUES entry must be `key: defineQueue('name', ...)`",
              );
              continue;
            }
            registryCalls.add(call);
            queues.set(key, { file: source.path, line: at(property), name });
          }
          return;
        }
        ts.forEachChild(node, visitRegistry);
      };
      visitRegistry(sf);
    }

    // Scheduled producers.
    if (source.path === SCHEDULES_FILE) {
      const visitSchedules = (node: ts.Node): void => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === 'SCHEDULES' &&
          node.initializer !== undefined
        ) {
          const list = unfreeze(node.initializer);
          if (!ts.isArrayLiteralExpression(list)) {
            finding(
              source.path,
              at(node),
              'queues/unresolved-producer',
              'SCHEDULES is not an array literal',
            );
            return;
          }
          for (const element of list.elements) {
            const entry = unwrap(element);
            const queueProp = ts.isObjectLiteralExpression(entry)
              ? entry.properties.find(
                  (p): p is ts.PropertyAssignment =>
                    ts.isPropertyAssignment(p) && staticName(p.name) === 'queue',
                )
              : undefined;
            const key = registryKey(queueProp?.initializer);
            if (key === undefined) {
              finding(
                source.path,
                at(element),
                'queues/unresolved-producer',
                'a SCHEDULES entry must be `{ queue: QUEUES.<key>, ... }`',
              );
            } else {
              producers.push({ file: source.path, line: at(element), key });
            }
          }
          return;
        }
        ts.forEachChild(node, visitSchedules);
      };
      visitSchedules(sf);
    }

    // Enqueue call sites already counted (their callee identifier is not a stray reference).
    const enqueueCallees = new Set<ts.Node>();

    const visit = (node: ts.Node): void => {
      // A queue defined anywhere but the registry, or defineQueue reached any other way.
      if (isRegistry) {
        if (isDefineQueueCall(node) && !registryCalls.has(node)) {
          finding(
            source.path,
            at(node),
            'queues/defined-outside-registry',
            `queues are defined in ${QUEUE_REGISTRY_FILE} (QUEUES), nowhere else`,
          );
        }
      } else if (
        (ts.isIdentifier(node) && node.text === 'defineQueue') ||
        literalText(node) === 'defineQueue'
      ) {
        finding(
          source.path,
          at(node),
          'queues/defined-outside-registry',
          `queues are defined in ${QUEUE_REGISTRY_FILE} (QUEUES), nowhere else`,
        );
      }

      // A binding called QUEUES that is not the registry or a plain import of it.
      if (ts.isIdentifier(node) && node.text === 'QUEUES' && !isRegistry && isBindingName(node)) {
        const parent = node.parent;
        const plainImport =
          ts.isImportSpecifier(parent) &&
          parent.propertyName === undefined &&
          (moduleOf(parent) === JOBS_MODULE || (inJobs && moduleOf(parent) === './queues.js'));
        const reExport = ts.isExportSpecifier(parent) && inJobs;
        if (!plainImport && !reExport) {
          finding(
            source.path,
            at(node),
            'queues/unresolved-registry',
            `QUEUES is the registry: import it from ${JOBS_MODULE}, never declare or alias it`,
          );
        }
      }

      // pg-boss, named anywhere outside the jobs package.
      if (!inJobs && PG_BOSS_TEXT.test(literalText(node) ?? '')) {
        finding(
          source.path,
          at(node),
          'queues/pg-boss-outside-jobs',
          'pg-boss is used only inside packages/jobs: enqueue with enqueueJob()',
        );
      }

      // The jobs tables, reached around enqueueJob().
      if (!inJobs && !inDb) {
        const text = literalText(node);
        if (
          (text !== undefined && JOBS_SQL_TEXT.test(text)) ||
          (ts.isIdentifier(node) && node.text === 'jobOutbox')
        ) {
          finding(
            source.path,
            at(node),
            'queues/jobs-tables-outside-jobs',
            'the outbox and the pgboss schema are reached only through packages/jobs',
          );
        }
      }

      if (!ENQUEUE_HOME.has(source.path)) {
        if (hidingImportOfJobs(node)) {
          finding(
            source.path,
            at(node),
            'queues/unresolved-producer',
            `import names from ${JOBS_MODULE} one by one (no namespace, dynamic or star import)`,
          );
        }

        // Enqueue calls.
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === ENQUEUE
        ) {
          enqueueCallees.add(node.expression);
          const key =
            node.arguments.length === 4 && !node.arguments.some(ts.isSpreadElement)
              ? registryKey(node.arguments[1])
              : undefined;
          if (key === undefined) {
            finding(
              source.path,
              at(node),
              'queues/unresolved-producer',
              'enqueueJob() takes four arguments and names its queue as QUEUES.<key>',
            );
          } else {
            producers.push({ file: source.path, line: at(node), key });
          }
        } else if (
          (ts.isIdentifier(node) && node.text === ENQUEUE && !enqueueCallees.has(node)) ||
          literalText(node) === ENQUEUE
        ) {
          const parent = node.parent;
          const plainImport =
            ts.isImportSpecifier(parent) &&
            parent.propertyName === undefined &&
            moduleOf(parent) === JOBS_MODULE;
          if (!plainImport) {
            finding(
              source.path,
              at(node),
              'queues/unresolved-producer',
              'enqueueJob is imported by name and called directly: no alias, no reference',
            );
          }
        }
      }

      // Handler maps.
      if (
        (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
        isHandlersType(node.type)
      ) {
        finding(
          source.path,
          at(node),
          'queues/unresolved-handler',
          'a handler map is checked against Handlers (satisfies), never cast to it',
        );
      }
      let map: ts.Expression | undefined;
      if (ts.isSatisfiesExpression(node) && isHandlersType(node.type)) map = node.expression;
      if (ts.isVariableDeclaration(node) && isHandlersType(node.type)) map = node.initializer;
      if (map !== undefined) {
        const literal = unwrap(map);
        if (source.path !== HANDLERS_FILE) {
          finding(
            source.path,
            at(node),
            'queues/unresolved-handler',
            `the handler map lives in ${HANDLERS_FILE}`,
          );
        } else if (!ts.isObjectLiteralExpression(literal)) {
          finding(
            source.path,
            at(node),
            'queues/unresolved-handler',
            'a handler map must be an object literal',
          );
        } else {
          handlerMaps.push({ file: source.path, line: at(node) });
          for (const property of literal.properties) {
            const key = ts.isSpreadAssignment(property) ? undefined : staticName(property.name);
            if (key === undefined) {
              finding(
                source.path,
                at(property),
                'queues/unresolved-handler',
                'a handler map lists each queue key itself (no spread, no computed key)',
              );
            } else {
              handlers.push({ file: source.path, line: at(property), key });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    if (!isCensus) visit(sf);
  }

  if (!registry.found) {
    finding(QUEUE_REGISTRY_FILE, 1, 'queues/unresolved-registry', 'no QUEUES registry found');
  }
  for (const extra of handlerMaps.slice(1)) {
    finding(extra.file, extra.line, 'queues/unresolved-handler', 'there is one handler map');
  }
  for (const [key, queue] of queues) {
    if (!producers.some((p) => p.key === key)) {
      finding(
        queue.file,
        queue.line,
        'queues/no-producer',
        `${queue.name} (QUEUES.${key}) is never enqueued or scheduled`,
      );
    }
    if (!handlers.some((h) => h.key === key)) {
      finding(
        queue.file,
        queue.line,
        'queues/no-handler',
        `${queue.name} (QUEUES.${key}) has no handler`,
      );
    }
  }
  for (const use of [...producers, ...handlers]) {
    if (!queues.has(use.key)) {
      finding(
        use.file,
        use.line,
        'queues/unknown-queue',
        `QUEUES.${use.key} is not in the registry`,
      );
    }
  }
  return sortFindings(findings);
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

/**
 * Only packages/jobs may depend on pg-boss: with pnpm's strict layout, a package that does not list
 * it cannot load it, however the import is spelled. `manifests` are package.json files.
 */
export function checkPgBossManifests(manifests: SourceFile[]): Finding[] {
  const findings: Finding[] = [];
  for (const manifest of manifests) {
    if (manifest.path === JOBS_MANIFEST) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(manifest.text);
    } catch {
      findings.push({
        file: manifest.path,
        line: 1,
        rule: 'queues/pg-boss-outside-jobs',
        message: 'package.json does not parse',
      });
      continue;
    }
    const record = (parsed ?? {}) as Record<string, unknown>;
    for (const field of DEPENDENCY_FIELDS) {
      const deps = record[field];
      if (typeof deps === 'object' && deps !== null && Object.hasOwn(deps, 'pg-boss')) {
        findings.push({
          file: manifest.path,
          line: 1,
          rule: 'queues/pg-boss-outside-jobs',
          message: `only ${JOBS_MANIFEST} depends on pg-boss (found in ${field})`,
        });
      }
    }
  }
  return sortFindings(findings);
}
