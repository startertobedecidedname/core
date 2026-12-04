// The queue-handler census (QUALITY §4, "Queue handlers"; ARCHITECTURE §11): every queue in the
// registry has a producer and a handler, and nothing produces or handles a queue the registry lacks.
// Code is read through the TypeScript AST, never by regex.
//
// It fails closed. A queue is defined only in the registry (`QUEUES` in packages/jobs/src/queues.ts,
// each entry `key: defineQueue('name', ...)`). A producer is one of:
// - an enqueue call, `<producer>.enqueue(ctx, QUEUES.<key>, payload, options)` (four arguments);
// - an entry of `SCHEDULES` in packages/jobs/src/schedules.ts, `{ queue: QUEUES.<key>, ... }`.
// A handler map is an object literal declared `satisfies Handlers` or typed `: Handlers`.
// Anything the census cannot resolve (a queue passed through a variable, a spread into a handler
// map, a registry entry that is not a literal defineQueue call) is a finding. pg-boss itself may be
// imported only inside packages/jobs, so no code can send to a queue around the registry.
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const QUEUE_REGISTRY_FILE = 'packages/jobs/src/queues.ts';
export const SCHEDULES_FILE = 'packages/jobs/src/schedules.ts';
const JOBS_PACKAGE = 'packages/jobs/';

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

function importsPgBoss(node: ts.Node): ts.Node | undefined {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteral(node.moduleSpecifier) &&
    /^pg-boss(\/|$)/.test(node.moduleSpecifier.text)
  ) {
    return node;
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
  ) {
    const arg = node.arguments[0];
    if (arg !== undefined && ts.isStringLiteral(arg) && /^pg-boss(\/|$)/.test(arg.text)) {
      return node;
    }
  }
  return undefined;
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

    // The registry.
    if (source.path === QUEUE_REGISTRY_FILE) {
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

    const visit = (node: ts.Node): void => {
      // A queue defined anywhere but the registry.
      if (isDefineQueueCall(node) && !registryCalls.has(node)) {
        finding(
          source.path,
          at(node),
          'queues/defined-outside-registry',
          `queues are defined in ${QUEUE_REGISTRY_FILE} (QUEUES), nowhere else`,
        );
      }

      // pg-boss outside the jobs package.
      const pgBoss = importsPgBoss(node);
      if (pgBoss !== undefined && !source.path.startsWith(JOBS_PACKAGE)) {
        finding(
          source.path,
          at(pgBoss),
          'queues/pg-boss-outside-jobs',
          'pg-boss is used only inside packages/jobs: enqueue through the job producer',
        );
      }

      // Enqueue calls.
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'enqueue' &&
        node.arguments.length === 4
      ) {
        const key = registryKey(node.arguments[1]);
        if (key === undefined) {
          finding(
            source.path,
            at(node),
            'queues/unresolved-producer',
            'enqueue() must name its queue as QUEUES.<key>',
          );
        } else {
          producers.push({ file: source.path, line: at(node), key });
        }
      }

      // Handler maps.
      let map: ts.Expression | undefined;
      if (ts.isSatisfiesExpression(node) && isHandlersType(node.type)) map = node.expression;
      if (ts.isVariableDeclaration(node) && isHandlersType(node.type)) map = node.initializer;
      if (map !== undefined) {
        const literal = unwrap(map);
        if (!ts.isObjectLiteralExpression(literal)) {
          finding(
            source.path,
            at(node),
            'queues/unresolved-handler',
            'a handler map must be an object literal',
          );
        } else {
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
    visit(sf);
  }

  if (!registry.found) {
    finding(QUEUE_REGISTRY_FILE, 1, 'queues/unresolved-registry', 'no QUEUES registry found');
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
