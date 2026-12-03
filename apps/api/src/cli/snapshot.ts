// Where the committed OpenAPI snapshot lives, and its exact byte form.
import { fileURLToPath } from 'node:url';
import type { OpenAPIV3 } from 'openapi-types';

export const SNAPSHOT_PATH = fileURLToPath(
  new URL('../../../../packages/contracts/openapi.json', import.meta.url),
);

/** The repo-relative path, for `git show <base>:<path>`. */
export const SNAPSHOT_REPO_PATH = 'packages/contracts/openapi.json';

export function serialise(doc: OpenAPIV3.Document): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}
