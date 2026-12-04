// QUALITY §2 gate 6: `openapi:check <base>`. Fails if the committed snapshot is not what the routes
// generate, or if it breaks the base's contract without a new major version. CI passes the PR's base
// (or the push's "before" commit; the all-zero id means there is no base contract).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gitIn, isZeroObjectId } from '@platform/ci/base';
import type { OpenAPIV3 } from 'openapi-types';
import { contractProblems, generateOpenApi } from '../openapi.js';
import { SNAPSHOT_PATH, SNAPSHOT_REPO_PATH, serialise } from './snapshot.js';

const base = process.argv[2];
if (!base) {
  process.stderr.write('usage: openapi:check <base-ref>\n');
  process.exit(2);
}

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const git = gitIn(repoRoot);

function baseDocument(ref: string): OpenAPIV3.Document | undefined {
  if (isZeroObjectId(ref)) return undefined;
  git(['rev-parse', '--verify', `${ref}^{commit}`]); // a bad ref fails loudly, never as "no base"
  try {
    git(['cat-file', '-e', `${ref}:${SNAPSHOT_REPO_PATH}`]);
  } catch {
    return undefined; // the base has no contract yet
  }
  // The file exists: a read or parse failure fails the check, never passes as "no base".
  return JSON.parse(git(['show', `${ref}:${SNAPSHOT_REPO_PATH}`])) as OpenAPIV3.Document;
}

const head = await generateOpenApi();
const problems: string[] = [];
if (readFileSync(SNAPSHOT_PATH, 'utf8') !== serialise(head)) {
  problems.push(
    `${SNAPSHOT_REPO_PATH} is out of date: run \`pnpm --filter @platform/api openapi:write\``,
  );
}
problems.push(...contractProblems(baseDocument(base), head));

if (problems.length > 0) {
  process.stderr.write(`API contract check failed:\n${problems.map((p) => `- ${p}`).join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`API contract check passed (${base.slice(0, 12)}..HEAD).\n`);
