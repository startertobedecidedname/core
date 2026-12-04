// The API contract (QUALITY §2 gate 6). The OpenAPI document is generated from the routes' zod
// schemas and committed as packages/contracts/openapi.json. A breaking change against the base
// branch's document needs a new major version (`API_VERSION`).
//
// What counts as breaking (QUALITY §2 gate 6), for a client built against the base document:
// - an operation, a response status or a content type removed;
// - a new required parameter, a request body made required, or a request field made required at
//   any depth;
// - a type changed anywhere, in a parameter, a request or a response;
// - a request enum value removed (or an enum added where any value was accepted);
// - a response field removed, or no longer always present, at any depth.
// Additions are compatible: new operations, statuses, optional request fields, response fields and
// request enum values. A new response enum value is compatible too: clients must handle unknown
// values (error codes grow). A schema combined with anyOf, oneOf or allOf is compared whole, with
// its named schemas expanded: any change to it is breaking. So is a change to any keyword the check
// does not know: it fails closed.
import type { OpenAPIV3 } from 'openapi-types';
import { buildApp } from './app.js';

/** The OpenAPI document for the app's real routes. */
export async function generateOpenApi(): Promise<OpenAPIV3.Document> {
  const app = await buildApp({ config: { logLevel: 'silent', trustProxy: [] } });
  try {
    await app.ready();
    return withoutUnusedSchemas(JSON.parse(JSON.stringify(app.swagger())) as OpenAPIV3.Document);
  } finally {
    await app.close();
  }
}

const REF = /"#\/components\/schemas\/([^"]+)"/g;

/**
 * Drops component schemas nothing references. The zod registry emits an input twin of every named
 * schema (`ErrorInput`), and those are noise until a request body uses one.
 */
function withoutUnusedSchemas(doc: OpenAPIV3.Document): OpenAPIV3.Document {
  const schemas = doc.components?.schemas;
  if (!schemas) return doc;
  const { components: _components, ...rest } = doc;
  const used = new Set<string>();
  let frontier = [JSON.stringify(rest)];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const text of frontier) {
      for (const [, name] of text.matchAll(REF)) {
        if (name !== undefined && !used.has(name) && schemas[name] !== undefined) {
          used.add(name);
          next.push(JSON.stringify(schemas[name]));
        }
      }
    }
    frontier = next;
  }
  const kept = Object.fromEntries(Object.entries(schemas).filter(([name]) => used.has(name)));
  return { ...doc, components: { ...doc.components, schemas: kept } };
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

type Schema = OpenAPIV3.SchemaObject;
type Mode = 'request' | 'response';

/**
 * A schema with a lone `allOf` member (what zod emits for an optional or nullable named schema)
 * unwrapped. The wrapper's own keywords (`nullable`, a description) stay, over the member's.
 */
function unwrap(doc: OpenAPIV3.Document, raw: Schema | Ref | undefined): Schema | undefined {
  let s = resolve<Schema>(doc, raw);
  for (let i = 0; s?.allOf?.length === 1 && i < 8; i++) {
    const { allOf, ...wrapper } = s;
    const member = resolve<Schema>(doc, allOf[0]);
    s = member && { ...member, ...wrapper };
  }
  return s;
}

/**
 * `raw` with every named schema written out in place, for comparing schemas whole. A name already
 * being expanded (a recursive schema) stays a reference, so the result is finite.
 */
function expanded(
  doc: OpenAPIV3.Document,
  raw: unknown,
  open: ReadonlySet<string> = new Set(),
): unknown {
  if (Array.isArray(raw)) return raw.map((x) => expanded(doc, x, open));
  if (typeof raw !== 'object' || raw === null) return raw;
  if (isRef(raw)) {
    if (open.has(raw.$ref)) return raw;
    return expanded(doc, resolve<Schema>(doc, raw) ?? raw, new Set(open).add(raw.$ref));
  }
  return Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, expanded(doc, v, open)] as const),
  );
}

/** Keywords that only document a schema: a change to them breaks no client. */
const DOC_ONLY = new Set([
  'description',
  'title',
  'example',
  'examples',
  'deprecated',
  'externalDocs',
]);

/** Keywords the comparison below handles. A change to any other keyword is breaking (fails closed). */
const COMPARED = new Set<string>([
  ...DOC_ONLY,
  'type',
  'nullable',
  'enum',
  'required',
  'properties',
  'additionalProperties',
  'items',
  'uniqueItems',
  'maxLength',
  'maxItems',
  'maxProperties',
  'maximum',
  'minLength',
  'minItems',
  'minProperties',
  'minimum',
  'pattern',
  'format',
  'multipleOf',
  'exclusiveMinimum',
  'exclusiveMaximum',
]);

// Bounds and formats. A request may only loosen them (a client's valid request stays valid); a
// response may only tighten them (a client's assumptions about what it receives still hold).
const UPPER_BOUNDS = ['maxLength', 'maxItems', 'maxProperties', 'maximum'] as const;
const LOWER_BOUNDS = ['minLength', 'minItems', 'minProperties', 'minimum'] as const;
const EXACT = ['pattern', 'format', 'multipleOf', 'exclusiveMinimum', 'exclusiveMaximum'] as const;

function constraintBreaks(b: Schema, h: Schema, where: string, mode: Mode, out: string[]): void {
  // For a request, `from` is the base and `to` the head; for a response the other way round, so
  // "to is stricter than from" is the breaking direction in both.
  const [from, to] = mode === 'request' ? [b, h] : [h, b];
  const verb = mode === 'request' ? 'tightened' : 'loosened';
  for (const k of UPPER_BOUNDS) {
    const f = from[k];
    const t = to[k];
    if (t !== undefined && (f === undefined || t < f)) out.push(`${where} ${verb} ${k}`);
  }
  for (const k of LOWER_BOUNDS) {
    const f = from[k];
    const t = to[k];
    if (t !== undefined && (f === undefined || t > f)) out.push(`${where} ${verb} ${k}`);
  }
  for (const k of EXACT) {
    if (to[k] !== undefined && to[k] !== from[k]) out.push(`${where} ${verb} ${k}`);
  }
  if (to.uniqueItems === true && from.uniqueItems !== true) {
    out.push(`${where} ${verb} uniqueItems`);
  }
  const nowClosed = h.additionalProperties === false;
  const wasClosed = b.additionalProperties === false;
  if (mode === 'request' && nowClosed && !wasClosed) {
    out.push(`${where} no longer accepts unknown fields`);
  }
}

/**
 * The named schema `raw` stands for, through any lone-`allOf` wrappers (zod's `.optional()` and
 * `.nullable()` of a named schema), or undefined if it is not a named schema.
 */
function innermostRef(raw: Schema | Ref | undefined): string | undefined {
  let s: Schema | Ref | undefined = raw;
  for (let i = 0; i < 8; i++) {
    if (isRef(s)) return s.$ref;
    if (s?.allOf?.length !== 1) return undefined;
    s = s.allOf[0];
  }
  return undefined;
}

/** Nesting deeper than this is not compared: the check fails closed instead. */
const MAX_DEPTH = 64;

/** Whether `null` became allowed in a response, or stopped being accepted in a request. */
function nullBreaks(b: Schema, h: Schema, where: string, mode: Mode, out: string[]): void {
  if (mode === 'request' && b.nullable === true && h.nullable !== true) {
    out.push(`${where} no longer accepts null`);
  }
  if (mode === 'response' && b.nullable !== true && h.nullable === true) {
    out.push(`${where} may now be null`);
  }
}

/**
 * Breaks between two schemas at `where` (`body.items[].qty`), as seen by a client. `seen` holds the
 * pairs of named schemas already being compared, reached directly or through lone-`allOf` wrappers,
 * so a recursive schema is walked once; at a repeated pair only the wrappers' nullability is
 * compared.
 */
function schemaBreaks(
  baseDoc: OpenAPIV3.Document,
  headDoc: OpenAPIV3.Document,
  baseRaw: Schema | Ref | undefined,
  headRaw: Schema | Ref | undefined,
  where: string,
  mode: Mode,
  out: string[],
  seen: Set<string> = new Set(),
  depth = 0,
): void {
  if (baseRaw === undefined) return;
  if (depth > MAX_DEPTH) {
    out.push(`${where} is nested too deeply to compare`);
    return;
  }
  const b = unwrap(baseDoc, baseRaw);
  const h = unwrap(headDoc, headRaw);
  if (!b || !h) {
    out.push(`${where} has a schema the check cannot resolve`);
    return;
  }
  const baseRef = innermostRef(baseRaw);
  const headRef = innermostRef(headRaw);
  if (baseRef !== undefined && headRef !== undefined) {
    const pair = `${mode}|${baseRef}|${headRef}`;
    if (seen.has(pair)) {
      nullBreaks(b, h, where, mode, out);
      return;
    }
    seen = new Set(seen).add(pair);
  }
  const walk = (from: Schema | Ref | undefined, to: Schema | Ref | undefined, at: string): void => {
    schemaBreaks(baseDoc, headDoc, from, to, at, mode, out, seen, depth + 1);
  };
  // A union the check cannot compare member by member: any change to it, or to a named schema it
  // reaches, counts as breaking.
  if (b.anyOf || b.oneOf || b.allOf || h.anyOf || h.oneOf || h.allOf) {
    if (JSON.stringify(expanded(baseDoc, b)) !== JSON.stringify(expanded(headDoc, h))) {
      out.push(`${where} changed a union (anyOf, oneOf or allOf), which the check cannot compare`);
    }
    return;
  }
  for (const key of new Set([...Object.keys(b), ...Object.keys(h)])) {
    const before = (b as Record<string, unknown>)[key];
    const after = (h as Record<string, unknown>)[key];
    if (COMPARED.has(key) || JSON.stringify(before) === JSON.stringify(after)) continue;
    out.push(`${where} changed ${key}, which the check cannot compare`);
  }
  if (b.type !== undefined && h.type !== undefined && b.type !== h.type) {
    out.push(`${where} changed type (${b.type} -> ${h.type})`);
    return;
  }
  if (mode === 'response' && b.type !== undefined && h.type === undefined) {
    out.push(`${where} no longer has a type (was ${b.type})`);
  }
  constraintBreaks(b, h, where, mode, out);
  if (mode === 'request' && b.type === undefined && h.type !== undefined) {
    out.push(`${where} now has a type (${h.type})`);
  }
  nullBreaks(b, h, where, mode, out);
  if (mode === 'request' && h.enum) {
    if (!b.enum) out.push(`${where} is now limited to listed values`);
    else {
      for (const value of b.enum) {
        if (!h.enum.includes(value))
          out.push(`${where} no longer accepts ${JSON.stringify(value)}`);
      }
    }
  }
  const baseRequired = new Set(b.required ?? []);
  const headRequired = new Set(h.required ?? []);
  if (mode === 'request') {
    for (const name of headRequired) {
      if (!baseRequired.has(name)) out.push(`${where}.${name} is now required`);
    }
  }
  for (const [name, baseProp] of Object.entries(b.properties ?? {})) {
    const headProp = h.properties?.[name];
    if (headProp === undefined) {
      if (mode === 'response') out.push(`${where}.${name} removed`);
      // A request field a client still sends is now an unknown field: refused by a closed
      // object, or held to the schema of the object's other fields.
      const refusesUnknown = h.additionalProperties === false;
      const unknownValues = h.additionalProperties;
      if (mode === 'request' && refusesUnknown) out.push(`${where}.${name} is no longer accepted`);
      if (mode === 'request' && typeof unknownValues === 'object') {
        walk(baseProp, unknownValues, `${where}.${name}`);
      }
      continue;
    }
    if (mode === 'response' && baseRequired.has(name) && !headRequired.has(name)) {
      out.push(`${where}.${name} is no longer always present`);
    }
    walk(baseProp, headProp, `${where}.${name}`);
  }
  // Unknown fields: `false` (refused), a schema (their values' type) or open. A request may only
  // open up; a response may only close down.
  const baseValues = b.additionalProperties;
  const headValues = h.additionalProperties;
  const baseTyped = typeof baseValues === 'object';
  const headTyped = typeof headValues === 'object';
  if (baseTyped && headTyped) walk(baseValues, headValues, `${where}{}`);
  const baseClosed = baseValues === false;
  const headClosed = headValues === false;
  const baseOpen = !baseClosed && !baseTyped;
  const headOpen = !headClosed && !headTyped;
  if (mode === 'request' && headTyped && baseOpen) {
    out.push(`${where} now limits the values of unknown fields`);
  }
  if (mode === 'response' && baseClosed && !headClosed) {
    out.push(`${where} may now carry unknown fields`);
  }
  if (mode === 'response' && baseTyped && headOpen) {
    out.push(`${where} no longer types the values of unknown fields`);
  }
  const baseItems = (b as Partial<OpenAPIV3.ArraySchemaObject>).items;
  const headItems = (h as Partial<OpenAPIV3.ArraySchemaObject>).items;
  if (baseItems && headItems) walk(baseItems, headItems, `${where}[]`);
  if (mode === 'request' && headItems && !baseItems) out.push(`${where} now types its items`);
  if (mode === 'response' && baseItems && !headItems) {
    out.push(`${where} no longer types its items`);
  }
}

/** Breaks between two content maps (request or response bodies), per media type. */
function contentBreaks(
  base: OpenAPIV3.Document,
  head: OpenAPIV3.Document,
  before: Record<string, OpenAPIV3.MediaTypeObject> | undefined,
  after: Record<string, OpenAPIV3.MediaTypeObject> | undefined,
  label: string,
  mode: Mode,
  out: string[],
): void {
  for (const [type, media] of Object.entries(before ?? {})) {
    const next = after?.[type];
    if (!next) {
      out.push(`${label} content type ${type} removed`);
      continue;
    }
    schemaBreaks(base, head, media.schema, next.schema, `${label} body`, mode, out);
  }
}

function parameters(doc: OpenAPIV3.Document, op: OpenAPIV3.OperationObject) {
  const out = new Map<string, OpenAPIV3.ParameterObject>();
  for (const p of op.parameters ?? []) {
    const param = resolve<OpenAPIV3.ParameterObject>(doc, p);
    if (param) out.set(`${param.in}.${param.name}`, param);
  }
  return out;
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
      const found: string[] = [];
      const wasRequired = requiredParams(base, before);
      for (const p of requiredParams(head, after)) {
        if (!wasRequired.has(p)) found.push(`new required parameter ${p}`);
      }
      const headParams = parameters(head, after);
      for (const [key, param] of parameters(base, before)) {
        const next = headParams.get(key);
        // A removed parameter fails closed: a strict query string refuses it with a 400, and the
        // document does not say whether the query string is strict.
        if (!next) found.push(`parameter ${key} removed`);
        else
          schemaBreaks(base, head, param.schema, next.schema, `parameter ${key}`, 'request', found);
      }
      const rbBefore = resolve<OpenAPIV3.RequestBodyObject>(base, before.requestBody);
      const rbAfter = resolve<OpenAPIV3.RequestBodyObject>(head, after.requestBody);
      if (rbAfter?.required === true && rbBefore?.required !== true) {
        found.push('request body is now required');
      }
      if (rbBefore)
        contentBreaks(
          base,
          head,
          rbBefore.content,
          rbAfter?.content ?? {},
          'request',
          'request',
          found,
        );
      for (const [status, rawResponse] of Object.entries(before.responses)) {
        if (!(status in after.responses)) {
          found.push(`response ${status} removed`);
          continue;
        }
        const r0 = resolve<OpenAPIV3.ResponseObject>(base, rawResponse);
        const r1 = resolve<OpenAPIV3.ResponseObject>(head, after.responses[status]);
        contentBreaks(
          base,
          head,
          r0?.content,
          r1?.content ?? {},
          `response ${status}`,
          'response',
          found,
        );
      }
      breaks.push(...found.map((f) => `${name}: ${f}`));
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
