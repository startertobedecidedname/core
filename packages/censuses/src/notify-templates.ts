// The notify-templates census (ROADMAP P0-14; QUALITY §4, "Literal UI strings", which the i18n key
// census covers for JSX): no literal user-facing text reaches a notification's recipient. Every
// channel adapter takes only a RenderedMessage (and checks `instanceof` at run time); only the
// renderer makes one, and only from catalogue messages. This census keeps that true in the source:
// - `new RenderedMessage(...)` appears in packages/notify/src/render.ts only
//   (`notify/rendered-outside-renderer`);
// - nothing is cast to a RenderedMessage, by `as` or `<...>` (`notify/rendered-cast`);
// - in the renderer, no argument of `new RenderedMessage(...)` holds a string or template literal
//   (`notify/literal-text`): its subject and text come from the translator.
// Tests are not scanned: they forge messages on purpose, to prove the adapters refuse them.
// Code is read through the TypeScript AST, never by regex (ENGINEERING-LESSONS #19).
import ts from 'typescript';
import { sortFindings, type Finding } from './finding.js';
import type { SourceFile } from './source-files.js';

export const RENDERER_FILE = 'packages/notify/src/render.ts';
const CLASS_NAME = 'RenderedMessage';
// This file names what it looks for, so its own code is not visited.
const CENSUS_FILE = 'packages/censuses/src/notify-templates.ts';

function isTestFile(file: string): boolean {
  return /(^|\/)test\//.test(file) || /\.test\.[cm]?[jt]sx?$/.test(file);
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** True when `node`'s subtree holds a node that `test` accepts. */
function holds(node: ts.Node, test: (n: ts.Node) => boolean): boolean {
  if (test(node)) return true;
  return ts.forEachChild(node, (child) => (holds(child, test) ? true : undefined)) === true;
}

const namesClass = (n: ts.Node): boolean => ts.isIdentifier(n) && n.text === CLASS_NAME;

const isLiteralText = (n: ts.Node): boolean =>
  ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n);

/** `new RenderedMessage(...)` or `new x.RenderedMessage(...)`. */
function isNewRendered(node: ts.Node): node is ts.NewExpression {
  if (!ts.isNewExpression(node)) return false;
  const target = node.expression;
  return namesClass(target) || (ts.isPropertyAccessExpression(target) && namesClass(target.name));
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
  const inRenderer = source.path === RENDERER_FILE;
  const visit = (node: ts.Node): void => {
    if (isNewRendered(node)) {
      if (!inRenderer) {
        add(
          node,
          'notify/rendered-outside-renderer',
          `only ${RENDERER_FILE} makes a ${CLASS_NAME} (from catalogue messages)`,
        );
      } else if ((node.arguments ?? []).some((arg) => holds(arg, isLiteralText))) {
        add(
          node,
          'notify/literal-text',
          `a ${CLASS_NAME}'s text comes from the catalogue, never from a literal`,
        );
      }
    }
    if (
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      holds(node.type, namesClass)
    ) {
      add(node, 'notify/rendered-cast', `nothing is cast to a ${CLASS_NAME}; render() makes one`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Every notify-templates finding in `sources` (repo-relative paths), tests excepted. */
export function checkNotifyTemplates(sources: readonly SourceFile[]): Finding[] {
  return sortFindings(
    sources.filter((s) => !isTestFile(s.path) && s.path !== CENSUS_FILE).flatMap(findingsIn),
  );
}
