// Writes the generated OpenAPI document to packages/contracts/openapi.json. Run after changing a
// route's schema, and commit the result: the snapshot test fails until you do.
import { writeFileSync } from 'node:fs';
import { generateOpenApi } from '../openapi.js';
import { SNAPSHOT_PATH, serialise } from './snapshot.js';

writeFileSync(SNAPSHOT_PATH, serialise(await generateOpenApi()));
process.stdout.write(`Wrote ${SNAPSHOT_PATH}\n`);
