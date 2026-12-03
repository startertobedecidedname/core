// Writes messages/en-XA/<namespace>.json from messages/en/<namespace>.json. Run it after any change
// to an en catalogue: `pnpm --filter @platform/i18n pseudo`. A test fails when the committed
// en-XA files differ from what this script would write.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { MessageTree } from '../src/messages.js';
import { pseudoLocaliseMessages } from '../src/pseudo.js';

const messagesDir = path.resolve(import.meta.dirname, '../messages');
const sourceDir = path.join(messagesDir, 'en');
const targetDir = path.join(messagesDir, 'en-XA');

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir);
for (const file of readdirSync(sourceDir).filter((f) => f.endsWith('.json'))) {
  const source = JSON.parse(readFileSync(path.join(sourceDir, file), 'utf8')) as MessageTree;
  writeFileSync(
    path.join(targetDir, file),
    `${JSON.stringify(pseudoLocaliseMessages(source), null, 2)}\n`,
  );
}
