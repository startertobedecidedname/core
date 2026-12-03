export interface ResidueFinding {
  file: string;
  line: number;
  rule: string;
  text: string;
}

/**
 * An allowed finding: the exact text of one line (trimmed, a trailing comma ignored), in one
 * file, for one rule. Anything else in that file is still reported.
 */
export interface ResidueAllowEntry {
  file: string;
  rule: string;
  match: string;
  reason: string;
}

const normalise = (line: string) => line.trim().replace(/,$/, '');

/**
 * Mutation residue (QUALITY §2 gate 13): constructs that switch code or a gate off, or narrow a
 * test run. `\s` also matches line breaks, so a construct that the formatter split over two lines
 * is still found. The `(?:…)` groups keep this file from matching its own patterns.
 */
export const RESIDUE_RULES: readonly { rule: string; pattern: RegExp }[] = [
  { rule: 'if-false', pattern: /\bif\s*\(\s*false\s*\)/g },
  { rule: 'and-false', pattern: /&&\s*false\b/g },
  { rule: 'false-and', pattern: /\bfalse\s*&&/g },
  { rule: 'or-true', pattern: /\|\|\s*true\b/g },
  { rule: 'true-or', pattern: /\btrue\s*\|\|/g },
  { rule: 'only', pattern: /\.(?:only)\b/g },
  { rule: 'skip', pattern: /\.(?:skip)(?:If)?\b/g },
  { rule: 'run-if', pattern: /\.(?:runIf)\b/g },
  { rule: 'yaml-if-false', pattern: /\bif:\s*['"]?(?:\$\{\{\s*)?(?:false)\b/g },
  {
    rule: 'continue-on-error',
    pattern: /\bcontinue-on-error:\s*['"]?(?:\$\{\{\s*)?(?:true)\b/g,
  },
  { rule: 'or-noop', pattern: /\|\|\s*:(?=\s|$|;|\))/g },
  { rule: 'or-exit-0', pattern: /\|\|\s*exit\s+0\b/g },
];

const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// Workflows, shell scripts, hooks and package scripts can switch a gate off too (a command or-ed
// with true never fails).
const SCRIPT_FILE = /(?:\.ya?ml|\.sh|\.bash)$|(?:^|\/)package\.json$|(?:^|\/)\.githooks\//;

export function isScanned(file: string): boolean {
  return CODE_FILE.test(file) || SCRIPT_FILE.test(file);
}

/** Decodes a path that git printed in C-style quotes (octal escapes are UTF-8 bytes). */
function unquote(quoted: string): string {
  const bytes: number[] = [];
  const simple: Record<string, string> = { n: '\n', t: '\t', '"': '"', '\\': '\\' };
  for (let i = 0; i < quoted.length; i++) {
    const ch = quoted.charAt(i);
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const octal = /^[0-7]{3}/.exec(quoted.slice(i + 1));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 3;
    } else {
      const next = quoted.charAt(i + 1);
      bytes.push(...Buffer.from(simple[next] ?? next, 'utf8'));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function parsePath(raw: string): string | null {
  let target = raw.trim();
  if (target === '/dev/null') return null;
  if (target.startsWith('"') && target.endsWith('"')) target = unquote(target.slice(1, -1));
  return target.replace(/^b\//, '');
}

/** Consecutive added lines (in the new file), with the unchanged line before and after them. */
interface Block {
  file: string;
  start: number;
  lines: string[];
  before: string | null;
  after: string | null;
}

function scanBlock(block: Block, allowlist: readonly ResidueAllowEntry[]): ResidueFinding[] {
  // The context lines let a match span an operator that stayed on an unchanged line, but a match
  // is reported only if it touches an added line.
  const prefix = block.before === null ? '' : `${block.before}\n`;
  const added = block.lines.join('\n');
  const text = prefix + added + (block.after === null ? '' : `\n${block.after}`);
  const addedStart = prefix.length;
  const addedEnd = addedStart + added.length;
  const found = new Map<string, ResidueFinding>();
  for (const { rule, pattern } of RESIDUE_RULES) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (end <= addedStart || start >= addedEnd) continue;
      const offset = Math.max(
        0,
        Math.min(
          block.lines.length - 1,
          added.slice(0, Math.max(0, start - addedStart)).split('\n').length - 1,
        ),
      );
      const lineText = block.lines[offset] ?? '';
      if (
        allowlist.some(
          (a) =>
            a.file === block.file && a.rule === rule && normalise(a.match) === normalise(lineText),
        )
      ) {
        continue;
      }
      const line = block.start + offset;
      found.set(`${String(line)}:${rule}`, { file: block.file, line, rule, text: lineText.trim() });
    }
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
}

/**
 * Scans the added lines of a unified diff (`git -c core.quotePath=false diff --unified=1`) for
 * residue. Hunk line counts decide what is content, so an added line that starts with "++ " is
 * never mistaken for a file header.
 */
export function scanDiff(diff: string, allowlist: readonly ResidueAllowEntry[]): ResidueFinding[] {
  const findings: ResidueFinding[] = [];
  let file: string | null = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  let block: Block | null = null;
  // The last unchanged line seen in this hunk: the new-file line just before the next added line.
  let lastContext: string | null = null;

  const flush = (after: string | null) => {
    if (block) findings.push(...scanBlock({ ...block, after }, allowlist));
    block = null;
  };

  for (const raw of diff.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      const marker = raw.charAt(0);
      const content = raw.slice(1);
      if (marker === '+') {
        if (file !== null && isScanned(file)) {
          block ??= { file, start: newLine, lines: [], before: lastContext, after: null };
          block.lines.push(content);
        }
        lastContext = null;
        newLine += 1;
        newLeft -= 1;
      } else if (marker === '-') {
        // A removed line is not in the new file: added lines on either side stay adjacent.
        oldLeft -= 1;
      } else if (marker === ' ') {
        flush(content);
        lastContext = content;
        newLine += 1;
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }

    flush(null);
    lastContext = null;
    if (raw.startsWith('+++ ')) {
      file = parsePath(raw.slice(4));
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLine = Number(hunk[2]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    }
  }
  flush(null);
  return findings;
}
