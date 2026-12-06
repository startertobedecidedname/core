// The notify-templates census (ROADMAP P0-14: templates hold no literal user-facing text). A
// channel adapter takes only a RenderedMessage, and only the renderer makes one, from catalogue
// keys; this census keeps it that way in the source.
import { describe, expect, it } from 'vitest';
import { formatFinding } from '../src/finding.js';
import { checkNotifyTemplates } from '../src/notify-templates.js';
import { listSourceFiles, readSourceFiles, repoRoot } from '../src/source-files.js';

const RENDER = 'packages/notify/src/render.ts';

function check(sources: Record<string, string>) {
  return checkNotifyTemplates(Object.entries(sources).map(([path, text]) => ({ path, text }))).map(
    (f) => `${f.file}:${String(f.line)} ${f.rule}`,
  );
}

describe('notify templates census', () => {
  it('finds nothing in the repository', () => {
    const root = repoRoot();
    const findings = checkNotifyTemplates(readSourceFiles(root, listSourceFiles(root)));
    expect(findings.map(formatFinding)).toEqual([]);
  }, 30_000);

  it('allows the renderer to make a message from formatted catalogue keys', () => {
    expect(
      check({
        [RENDER]: `export class RenderedMessage {}\nconst m = new RenderedMessage(MINT, channel, subject, format(templates.text));`,
      }),
    ).toEqual([]);
  });

  it('finds a message made anywhere else, a cast to one, and literal text in the renderer', () => {
    expect(
      check({
        'packages/notify/src/send.ts': `const m = new RenderedMessage(MINT, 'email', 'Hi', 'Hello there');`,
        'apps/worker/src/x.ts': `const m = { channel: 'email', text: 'Hi' } as RenderedMessage;`,
        'apps/worker/src/y.ts': `const m = <RenderedMessage>(<unknown>{ text: 'Hi' });`,
        'apps/api/src/z.ts': `const m = x as unknown as import('@platform/notify').RenderedMessage;`,
        [RENDER]: `const a = new RenderedMessage(MINT, channel, 'Subject', format(k));\nconst b = new RenderedMessage(MINT, channel, undefined, \`Hello \${name}\`);`,
      }),
    ).toEqual([
      'apps/api/src/z.ts:1 notify/rendered-cast',
      'apps/worker/src/x.ts:1 notify/rendered-cast',
      'apps/worker/src/y.ts:1 notify/rendered-cast',
      'packages/notify/src/render.ts:1 notify/literal-text',
      'packages/notify/src/render.ts:2 notify/literal-text',
      'packages/notify/src/send.ts:1 notify/rendered-outside-renderer',
    ]);
  });
});
