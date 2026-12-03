// The API contract (QUALITY §2 gate 6). The OpenAPI document is generated from the routes' zod
// schemas and committed as packages/contracts/openapi.json. A breaking change against the base
// branch's document needs a new major version (`API_VERSION`).
//
// What counts as breaking here (the checks a client is most likely to trip on): a removed
// operation, a removed response status, a new required parameter, a request body that becomes
// required, and a body field that becomes required. Changes to response shapes and types are caught
// by the snapshot review, not by this check.
import type { OpenAPIV3 } from 'openapi-types';
import { buildApp } from './app.js';

/** The OpenAPI document for the app's real routes. */
export async function generateOpenApi(): Promise<OpenAPIV3.Document> {
  const app = await buildApp({ config: { logLevel: 'silent', trustProxy: [] } });
  try {
    await app.ready();
    return JSON.parse(JSON.stringify(app.swagger())) as OpenAPIV3.Document;
  } finally {
    await app.close();
  }
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

type Ref = OpenAPIV3.ReferenceObject;
const isRef = (x: unknown): x is Ref => typeof x === 'object' && x !== null && '$ref' in x;

function resolve<T>(doc: OpenAPIV3.Document, x: T | Ref | undefined): T | undefined {
  if (!isRef(x)) return x;
  const name = x.$ref.replace('#/components/schemas/', '');
  return doc.components?.schemas?.[name] as T | undefined;
}

function requiredParams(doc: OpenAPIV3.Document, op: OpenAPIV3.OperationObject): Set<string> {
  const out = new Set<string>();
  for (const p of op.parameters ?? []) {
    const param = resolve<OpenAPIV3.ParameterObject>(doc, p);
    if (param?.required) out.add(`${param.in}.${param.name}`);
  }
  return out;
}

function body(doc: OpenAPIV3.Document, op: OpenAPIV3.OperationObject) {
  const rb = resolve<OpenAPIV3.RequestBodyObject>(doc, op.requestBody);
  const schema = resolve<OpenAPIV3.SchemaObject>(doc, rb?.content['application/json']?.schema);
  return { required: rb?.required === true, fields: new Set(schema?.required ?? []) };
}

/** Every breaking change from `base` to `head`. */
export function contractBreaks(base: OpenAPIV3.Document, head: OpenAPIV3.Document): string[] {
  const breaks: string[] = [];
  for (const [path, baseItem] of Object.entries(base.paths)) {
    for (const method of METHODS) {
      const before = baseItem?.[method];
      if (!before) continue;
      const name = `${method.toUpperCase()} ${path}`;
      const after = head.paths[path]?.[method];
      if (!after) {
        breaks.push(`${name}: operation removed`);
        continue;
      }
      for (const status of Object.keys(before.responses)) {
        if (!(status in after.responses)) breaks.push(`${name}: response ${status} removed`);
      }
      const wasRequired = requiredParams(base, before);
      for (const p of requiredParams(head, after)) {
        if (!wasRequired.has(p)) breaks.push(`${name}: new required parameter ${p}`);
      }
      const b = body(base, before);
      const h = body(head, after);
      if (h.required && !b.required) breaks.push(`${name}: request body is now required`);
      for (const field of h.fields) {
        if (!b.fields.has(field)) breaks.push(`${name}: body field ${field} is now required`);
      }
    }
  }
  return breaks;
}

const major = (version: string): number => Number.parseInt(version.split('.')[0] ?? '', 10);

/** Breaking changes that come without a new major version (with one, any change is allowed). */
export function contractProblems(
  base: OpenAPIV3.Document | undefined,
  head: OpenAPIV3.Document,
): string[] {
  if (!base || major(head.info.version) > major(base.info.version)) return [];
  const breaks = contractBreaks(base, head);
  if (breaks.length > 0) {
    breaks.push(
      `breaking changes need a new major version (${base.info.version} -> ${head.info.version})`,
    );
  }
  return breaks;
}
