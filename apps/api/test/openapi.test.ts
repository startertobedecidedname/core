// The API contract (QUALITY §2 gate 6): the OpenAPI document generated from the routes' zod schemas
// is committed, and a breaking change needs a new major version.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { OpenAPIV3 } from 'openapi-types';
import { describe, expect, it } from 'vitest';
import { API_VERSION } from '@platform/contracts';
import { contractBreaks, contractProblems, generateOpenApi } from '../src/openapi.js';

const snapshotPath = createRequire(import.meta.url).resolve('@platform/contracts/openapi.json');

describe('OpenAPI snapshot', () => {
  it('matches the committed snapshot (run `pnpm --filter @platform/api openapi:write`)', async () => {
    const committed: unknown = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    expect(await generateOpenApi()).toEqual(committed);
  });

  it('describes the health routes and the error model, at the contract version', async () => {
    const doc = await generateOpenApi();
    expect(doc.info.version).toBe(API_VERSION);
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/health', '/ready']));
    expect(doc.paths['/ready']?.get?.responses).toHaveProperty('503');
    expect(doc.components?.schemas).toHaveProperty('Error');
  });

  it('resolves every $ref in the document', async () => {
    const doc = await generateOpenApi();
    const refs: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node !== null && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
          if (key === '$ref' && typeof value === 'string') refs.push(value);
          else walk(value);
        }
      }
    };
    walk(doc);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref, ref).toMatch(/^#\//);
      let target: unknown = doc;
      for (const part of ref.slice(2).split('/')) {
        const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
        target =
          target !== null && typeof target === 'object'
            ? (target as Record<string, unknown>)[key]
            : undefined;
      }
      expect(target, ref).toBeTypeOf('object');
    }
  });

  it('lists only component schemas that something references', async () => {
    const doc = await generateOpenApi();
    const schemas = Object.keys(doc.components?.schemas ?? {});
    const { components: _components, ...rest } = doc;
    const text = JSON.stringify(rest) + JSON.stringify(doc.components?.schemas ?? {});
    for (const name of schemas) {
      expect(text, name).toContain(`"#/components/schemas/${name}"`);
    }
  });
});

const op = (responses: string[], extra: Partial<OpenAPIV3.OperationObject> = {}) => ({
  responses: Object.fromEntries(responses.map((s) => [s, { description: s }])),
  ...extra,
});
const doc = (version: string, paths: OpenAPIV3.PathsObject): OpenAPIV3.Document => ({
  openapi: '3.0.3',
  info: { title: 'API', version },
  paths,
});
const jsonBody = (required: string[], properties: string[], bodyRequired = true) => ({
  required: bodyRequired,
  content: {
    'application/json': {
      schema: {
        type: 'object' as const,
        required,
        properties: Object.fromEntries(properties.map((p) => [p, { type: 'string' as const }])),
      },
    },
  },
});

describe('breaking-change detection', () => {
  const base = doc('1.2.0', {
    '/items/{id}': {
      get: op(['200', '404'], {
        parameters: [{ in: 'path', name: 'id', required: true }],
      }),
      patch: op(['200'], { requestBody: jsonBody(['name'], ['name', 'note']) }),
    },
    '/health': { get: op(['200']) },
  });

  it('finds nothing between identical documents', () => {
    expect(contractBreaks(base, base)).toEqual([]);
  });

  it('allows additions: a new route, a new optional field, a new response', () => {
    const head = structuredClone(base);
    head.paths['/new'] = { get: op(['200']) };
    head.paths['/health'] = { get: op(['200', '503']) };
    const patch = head.paths['/items/{id}']?.patch;
    if (patch) patch.requestBody = jsonBody(['name'], ['name', 'note', 'extra']);
    expect(contractBreaks(base, head)).toEqual([]);
  });

  it('flags a removed operation', () => {
    const head = structuredClone(base);
    delete head.paths['/health'];
    expect(contractBreaks(base, head)).toEqual(['GET /health: operation removed']);
  });

  it('flags a removed response status', () => {
    const head = structuredClone(base);
    head.paths['/items/{id}'] = {
      ...head.paths['/items/{id}'],
      get: op(['200'], { parameters: [{ in: 'path', name: 'id', required: true }] }),
    };
    expect(contractBreaks(base, head)).toEqual(['GET /items/{id}: response 404 removed']);
  });

  it('flags a new required parameter', () => {
    const head = structuredClone(base);
    head.paths['/health'] = {
      get: op(['200'], { parameters: [{ in: 'query', name: 'deep', required: true }] }),
    };
    expect(contractBreaks(base, head)).toEqual(['GET /health: new required parameter query.deep']);
  });

  it('flags a newly required body field and a newly required body', () => {
    const head = structuredClone(base);
    const patch = head.paths['/items/{id}']?.patch;
    if (patch) patch.requestBody = jsonBody(['name', 'note'], ['name', 'note']);
    expect(contractBreaks(base, head)).toEqual([
      'PATCH /items/{id}: request body.note is now required',
    ]);

    const optionalBody = structuredClone(base);
    const p2 = optionalBody.paths['/items/{id}']?.patch;
    if (p2) p2.requestBody = jsonBody(['name'], ['name', 'note'], false);
    expect(contractBreaks(optionalBody, base)).toEqual([
      'PATCH /items/{id}: request body is now required',
    ]);
  });

  it('passes a breaking change only with a new major version', () => {
    const head = structuredClone(base);
    delete head.paths['/health'];
    expect(contractProblems(base, head)).toEqual([
      'GET /health: operation removed',
      'breaking changes need a new major version (1.2.0 -> 1.2.0)',
    ]);
    head.info.version = '1.3.0';
    expect(contractProblems(base, head)).toHaveLength(2);
    head.info.version = '2.0.0';
    expect(contractProblems(base, head)).toEqual([]);
  });

  // A small document with one request schema and one response schema, both with nesting.
  const shaped = (
    request: OpenAPIV3.SchemaObject,
    response: OpenAPIV3.SchemaObject,
    responseType = 'application/json',
  ): OpenAPIV3.Document =>
    doc('1.0.0', {
      '/orders': {
        post: {
          requestBody: { required: true, content: { 'application/json': { schema: request } } },
          responses: {
            '200': { description: 'ok', content: { [responseType]: { schema: response } } },
          },
        },
      },
    });
  const request: OpenAPIV3.SchemaObject = {
    type: 'object',
    required: ['kind'],
    properties: {
      kind: { type: 'string', enum: ['pickup', 'delivery'] },
      address: {
        type: 'object',
        required: ['line1'],
        properties: { line1: { type: 'string' }, line2: { type: 'string' } },
      },
      items: { type: 'array', items: { type: 'object', properties: { qty: { type: 'integer' } } } },
    },
  };
  const response: OpenAPIV3.SchemaObject = {
    type: 'object',
    required: ['id', 'status'],
    properties: {
      id: { type: 'string' },
      status: { type: 'string', enum: ['open', 'done'] },
      total: {
        type: 'object',
        required: ['amount'],
        properties: { amount: { type: 'integer' }, note: { type: 'string' } },
      },
    },
  };
  const edit = (fn: (req: OpenAPIV3.SchemaObject, res: OpenAPIV3.SchemaObject) => void) => {
    const req = structuredClone(request);
    const res = structuredClone(response);
    fn(req, res);
    return contractBreaks(shaped(request, response), shaped(req, res));
  };
  const prop = (s: OpenAPIV3.SchemaObject, name: string) =>
    s.properties?.[name] as OpenAPIV3.SchemaObject;

  it('allows compatible shape changes: a new optional request field, a new response field, a wider request enum', () => {
    expect(
      edit((req, res) => {
        req.properties = { ...req.properties, extra: { type: 'string' } };
        res.properties = { ...res.properties, extra: { type: 'string' } };
        prop(req, 'kind').enum = ['pickup', 'delivery', 'dine_in'];
      }),
    ).toEqual([]);
  });

  it('flags a request field made required at any depth', () => {
    expect(
      edit((req) => {
        prop(req, 'address').required = ['line1', 'line2'];
        const item = (prop(req, 'items') as OpenAPIV3.ArraySchemaObject)
          .items as OpenAPIV3.SchemaObject;
        item.required = ['qty'];
      }),
    ).toEqual([
      'POST /orders: request body.address.line2 is now required',
      'POST /orders: request body.items[].qty is now required',
    ]);
  });

  it('flags a type change, in a request or a response', () => {
    expect(
      edit((req, res) => {
        prop(prop(req, 'address'), 'line1').type = 'integer';
        prop(res, 'id').type = 'integer';
      }),
    ).toEqual([
      'POST /orders: request body.address.line1 changed type (string -> integer)',
      'POST /orders: response 200 body.id changed type (string -> integer)',
    ]);
  });

  it('flags a request enum value removed', () => {
    expect(
      edit((req) => {
        prop(req, 'kind').enum = ['pickup'];
      }),
    ).toEqual(['POST /orders: request body.kind no longer accepts "delivery"']);
  });

  it('flags a response field removed or made optional, at any depth', () => {
    expect(
      edit((_req, res) => {
        delete res.properties?.status;
        res.required = ['id'];
        prop(res, 'total').required = [];
        delete prop(res, 'total').properties?.note;
      }),
    ).toEqual([
      'POST /orders: response 200 body.status removed',
      'POST /orders: response 200 body.total.amount is no longer always present',
      'POST /orders: response 200 body.total.note removed',
    ]);
  });

  it('flags a content type removed from a request or a response', () => {
    const base = shaped(request, response);
    const head = shaped(request, response, 'text/plain');
    const post = head.paths['/orders']?.post;
    if (post) post.requestBody = { content: { 'application/xml': { schema: request } } };
    expect(contractBreaks(base, head)).toEqual([
      'POST /orders: request content type application/json removed',
      'POST /orders: response 200 content type application/json removed',
    ]);
  });

  it('handles a recursive schema without overflowing, and still finds a break inside it', () => {
    const withTree = (leafType: 'string' | 'integer'): OpenAPIV3.Document => {
      const d = shaped(request, { $ref: '#/components/schemas/Tree' } as OpenAPIV3.SchemaObject);
      d.components = {
        schemas: {
          Tree: {
            type: 'object',
            required: ['label'],
            properties: {
              label: { type: leafType },
              children: { type: 'array', items: { $ref: '#/components/schemas/Tree' } },
            },
          },
        },
      };
      return d;
    };
    expect(contractBreaks(withTree('string'), withTree('string'))).toEqual([]);
    expect(contractBreaks(withTree('string'), withTree('integer'))).toEqual([
      'POST /orders: response 200 body.label changed type (string -> integer)',
    ]);
  });

  it('flags nullability, record value and lone-allOf changes, and untyped-to-typed requests', () => {
    expect(
      edit((req, res) => {
        prop(res, 'id').nullable = true;
        req.properties = { ...req.properties, any: { type: 'string' } };
      }),
    ).toEqual(['POST /orders: response 200 body.id may now be null']); // the new request field is fine
    const base = shaped(
      {
        type: 'object',
        properties: { anything: {}, n: { type: 'string', nullable: true } },
      },
      {
        type: 'object',
        required: ['m', 'ref'],
        properties: {
          m: { type: 'object', additionalProperties: { type: 'string' } },
          ref: { allOf: [{ $ref: '#/components/schemas/Item' }] },
          id: { type: 'string' },
        },
      },
    );
    base.components = {
      schemas: {
        Item: { type: 'object', required: ['sku'], properties: { sku: { type: 'string' } } },
      },
    };
    const head = structuredClone(base);
    const post = head.paths['/orders']?.post as OpenAPIV3.OperationObject;
    const reqSchema = (post.requestBody as OpenAPIV3.RequestBodyObject).content['application/json']
      ?.schema as OpenAPIV3.SchemaObject;
    const resSchema = (post.responses['200'] as OpenAPIV3.ResponseObject).content?.[
      'application/json'
    ]?.schema as OpenAPIV3.SchemaObject;
    (reqSchema.properties as Record<string, OpenAPIV3.SchemaObject>).anything = { type: 'integer' };
    (reqSchema.properties as Record<string, OpenAPIV3.SchemaObject>).n = { type: 'string' };
    (resSchema.properties as Record<string, OpenAPIV3.SchemaObject>).m = {
      type: 'object',
      additionalProperties: { type: 'integer' },
    };
    (resSchema.properties as Record<string, OpenAPIV3.SchemaObject>).id = {
      type: 'string',
      nullable: true,
    };
    (head.components?.schemas?.Item as OpenAPIV3.SchemaObject).required = [];
    expect(contractBreaks(base, head)).toEqual([
      'POST /orders: request body.anything now has a type (integer)',
      'POST /orders: request body.n no longer accepts null',
      'POST /orders: response 200 body.m{} changed type (string -> integer)',
      'POST /orders: response 200 body.ref.sku is no longer always present',
      'POST /orders: response 200 body.id may now be null',
    ]);
  });

  it('flags a request constraint tightened: bounds, pattern, format, closed objects', () => {
    expect(
      edit((req) => {
        prop(prop(req, 'address'), 'line1').maxLength = 10;
        prop(prop(req, 'address'), 'line2').format = 'email';
        prop(req, 'address').additionalProperties = false;
        const items = prop(req, 'items') as OpenAPIV3.ArraySchemaObject;
        items.minItems = 1;
        prop(items.items as OpenAPIV3.SchemaObject, 'qty').minimum = 5;
      }),
    ).toEqual([
      'POST /orders: request body.address no longer accepts unknown fields',
      'POST /orders: request body.address.line1 tightened maxLength',
      'POST /orders: request body.address.line2 tightened format',
      'POST /orders: request body.items tightened minItems',
      'POST /orders: request body.items[].qty tightened minimum',
    ]);
  });

  it('allows a request constraint loosened, and a response constraint tightened', () => {
    const tight = structuredClone(request);
    prop(prop(tight, 'address'), 'line1').maxLength = 10;
    prop(tight, 'kind').pattern = '^[a-z]+$';
    const looseResponse = structuredClone(response);
    prop(looseResponse, 'id').maxLength = 64;
    const loose = structuredClone(request);
    prop(prop(loose, 'address'), 'line1').maxLength = 100;
    const tighterResponse = structuredClone(response);
    prop(tighterResponse, 'id').maxLength = 32;
    prop(tighterResponse, 'id').format = 'uuid';
    expect(contractBreaks(shaped(tight, looseResponse), shaped(loose, tighterResponse))).toEqual(
      [],
    );
  });

  it('flags a response constraint loosened, and a response field that loses its type', () => {
    const base = structuredClone(response);
    prop(base, 'id').maxLength = 32;
    prop(base, 'id').format = 'uuid';
    const head = structuredClone(response);
    head.properties = { ...head.properties, status: {} };
    expect(contractBreaks(shaped(request, base), shaped(request, head))).toEqual([
      'POST /orders: response 200 body.id loosened maxLength',
      'POST /orders: response 200 body.id loosened format',
      'POST /orders: response 200 body.status no longer has a type (was string)',
    ]);
  });

  it('flags any change to a union it cannot compare, in a request or a response', () => {
    const withUnion = (members: OpenAPIV3.SchemaObject[]) => {
      const req = structuredClone(request);
      req.properties = { ...req.properties, code: { anyOf: members } };
      const res = structuredClone(response);
      res.properties = { ...res.properties, code: { oneOf: members } };
      return shaped(req, res);
    };
    expect(
      contractBreaks(
        withUnion([{ type: 'string' }, { type: 'integer' }]),
        withUnion([{ type: 'string' }, { type: 'integer' }]),
      ),
    ).toEqual([]);
    expect(
      contractBreaks(
        withUnion([{ type: 'string' }]),
        withUnion([{ type: 'string' }, { type: 'integer' }]),
      ),
    ).toEqual([
      'POST /orders: request body.code changed a union (anyOf, oneOf or allOf), which the check cannot compare',
      'POST /orders: response 200 body.code changed a union (anyOf, oneOf or allOf), which the check cannot compare',
    ]);
  });

  // Named schemas, in the shapes zod emits: `Item.nullable()` is `{ nullable, allOf: [$ref] }`.
  const withNamed = (
    req: OpenAPIV3.SchemaObject,
    res: OpenAPIV3.SchemaObject,
    schemas: Record<string, OpenAPIV3.SchemaObject>,
  ) => {
    const d = shaped(req, res);
    d.components = { schemas: structuredClone(schemas) };
    return d;
  };
  const card: OpenAPIV3.SchemaObject = {
    type: 'object',
    required: ['last4', 'brand'],
    properties: { last4: { type: 'string' }, brand: { type: 'string' } },
  };
  const bank: OpenAPIV3.SchemaObject = {
    type: 'object',
    required: ['iban'],
    properties: { iban: { type: 'string' } },
  };
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

  it('flags a named schema made nullable in a response, or no longer nullable in a request', () => {
    const res = (nullable: boolean): OpenAPIV3.SchemaObject => ({
      type: 'object',
      required: ['card'],
      properties: { card: nullable ? { nullable: true, allOf: [ref('Card')] } : ref('Card') },
    });
    const req = (nullable: boolean): OpenAPIV3.SchemaObject => ({
      type: 'object',
      properties: { card: nullable ? { nullable: true, allOf: [ref('Card')] } : ref('Card') },
    });
    const at = (reqNull: boolean, resNull: boolean) =>
      withNamed(req(reqNull), res(resNull), { Card: card });
    expect(contractBreaks(at(false, false), at(true, false))).toEqual([]);
    expect(contractBreaks(at(true, false), at(false, true))).toEqual([
      'POST /orders: request body.card no longer accepts null',
      'POST /orders: response 200 body.card may now be null',
    ]);
  });

  it('flags a change inside a named schema that a union reaches, in a request or a response', () => {
    const union: OpenAPIV3.SchemaObject = { oneOf: [ref('Card'), ref('Bank')] };
    const req = { type: 'object', properties: { pay: union } } as OpenAPIV3.SchemaObject;
    const res = {
      type: 'object',
      required: ['pay'],
      properties: { pay: union },
    } as OpenAPIV3.SchemaObject;
    const before = withNamed(req, res, { Card: card, Bank: bank });
    expect(contractBreaks(before, withNamed(req, res, { Card: card, Bank: bank }))).toEqual([]);
    const fewer = structuredClone(card);
    fewer.required = ['last4'];
    expect(contractBreaks(before, withNamed(req, res, { Card: fewer, Bank: bank }))).toEqual([
      'POST /orders: request body.pay changed a union (anyOf, oneOf or allOf), which the check cannot compare',
      'POST /orders: response 200 body.pay changed a union (anyOf, oneOf or allOf), which the check cannot compare',
    ]);
    // A recursive member is expanded once, not forever.
    const tree: OpenAPIV3.SchemaObject = {
      type: 'object',
      properties: { kids: { type: 'array', items: { anyOf: [ref('Tree'), ref('Card')] } } },
    };
    const recursive = withNamed(
      req,
      { type: 'object', properties: { t: ref('Tree') } },
      {
        Card: card,
        Bank: bank,
        Tree: tree,
      },
    );
    expect(contractBreaks(recursive, structuredClone(recursive))).toEqual([]);
  });

  it('flags a request field removed from an object that refuses unknown fields', () => {
    const closed = structuredClone(request);
    closed.additionalProperties = false;
    const fewer = structuredClone(closed);
    delete fewer.properties?.kind;
    fewer.required = [];
    expect(contractBreaks(shaped(closed, response), shaped(fewer, response))).toEqual([
      'POST /orders: request body.kind is no longer accepted',
    ]);
    // An open object ignores the field a client still sends: compatible.
    const open = structuredClone(request);
    delete open.properties?.kind;
    open.required = [];
    expect(contractBreaks(shaped(request, response), shaped(open, response))).toEqual([]);
  });

  it('fails closed on a keyword it does not compare, and ignores documentation keywords', () => {
    expect(
      edit((req, res) => {
        prop(req, 'kind').description = 'how the order reaches the customer';
        prop(res, 'id').example = 'ord_1';
        prop(res, 'id').deprecated = true;
      }),
    ).toEqual([]);
    expect(
      edit((req, res) => {
        prop(req, 'kind').not = { type: 'string', enum: ['pickup'] };
        prop(res, 'status').readOnly = true;
      }),
    ).toEqual([
      'POST /orders: request body.kind changed not, which the check cannot compare',
      'POST /orders: response 200 body.status changed readOnly, which the check cannot compare',
    ]);
  });

  // zod 4 emits a named schema's self-reference through `.optional()` as `{ allOf: [$ref] }` and
  // through `.nullable()` as `{ nullable: true, allOf: [$ref] }`: not bare references.
  it('walks a schema that refers to itself through optional or nullable wrappers once', () => {
    const linked = (wrap: 'optional' | 'nullable', idType: 'string' | 'integer') => {
      const next =
        wrap === 'optional' ? { allOf: [ref('Node')] } : { nullable: true, allOf: [ref('Node')] };
      return withNamed(request, { type: 'object', properties: { head: next } } as never, {
        Node: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: idType }, next },
          additionalProperties: { type: 'array', items: next as never },
        },
      });
    };
    for (const wrap of ['optional', 'nullable'] as const) {
      expect(contractBreaks(linked(wrap, 'string'), linked(wrap, 'string')), wrap).toEqual([]);
      expect(contractBreaks(linked(wrap, 'string'), linked(wrap, 'integer')), wrap).toEqual([
        'POST /orders: response 200 body.head.id changed type (string -> integer)',
      ]);
    }
    // Made nullable at the self-reference, a site that is reached again: still flagged there.
    expect(contractBreaks(linked('optional', 'string'), linked('nullable', 'string'))).toEqual([
      'POST /orders: response 200 body.head may now be null',
      'POST /orders: response 200 body.head.next may now be null',
      'POST /orders: response 200 body.head{}[] may now be null',
    ]);
  });

  it('fails closed on nesting too deep to compare, and on a schema it cannot resolve', () => {
    let deep: OpenAPIV3.SchemaObject = { type: 'string' };
    for (let i = 0; i < 70; i++) deep = { type: 'object', properties: { x: deep } };
    const breaks = contractBreaks(shaped(request, deep), shaped(request, deep));
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toMatch(/is nested too deeply to compare$/);
    const missing = withNamed(request, { type: 'object', properties: { a: ref('Gone') } }, {});
    expect(contractBreaks(missing, structuredClone(missing))).toEqual([
      'POST /orders: response 200 body.a has a schema the check cannot resolve',
    ]);
  });

  it('flags a removed query parameter: a strict query string refuses it', () => {
    const withQuery = (names: string[]) =>
      doc('1.0.0', {
        '/things': {
          get: op(['200'], {
            parameters: names.map((name) => ({ in: 'query', name, required: false })),
          }),
        },
      });
    expect(contractBreaks(withQuery(['limit', 'cursor']), withQuery(['limit']))).toEqual([
      'GET /things: parameter query.cursor removed',
    ]);
    expect(contractBreaks(withQuery(['limit']), withQuery(['limit', 'cursor']))).toEqual([]);
  });

  it('compares unknown fields and items both ways: typed, closed or open', () => {
    const catchall = structuredClone(request);
    catchall.additionalProperties = { type: 'string' };
    const looseResponse = structuredClone(response);
    const closedResponse = structuredClone(response);
    closedResponse.additionalProperties = false;
    expect(
      contractBreaks(shaped(request, closedResponse), shaped(catchall, looseResponse)),
    ).toEqual([
      'POST /orders: request body now limits the values of unknown fields',
      'POST /orders: response 200 body may now carry unknown fields',
    ]);
    const typedResponse = structuredClone(response);
    typedResponse.additionalProperties = { type: 'string' };
    expect(contractBreaks(shaped(request, typedResponse), shaped(request, response))).toEqual([
      'POST /orders: response 200 body no longer types the values of unknown fields',
    ]);
    // A request field removed from an object whose unknown fields must be strings: a client that
    // still sends its array is refused.
    const fewer = structuredClone(catchall);
    delete fewer.properties?.items;
    expect(contractBreaks(shaped(catchall, response), shaped(fewer, response))).toEqual([
      'POST /orders: request body.items changed type (array -> string)',
    ]);
    const untypedItems = structuredClone(response);
    untypedItems.properties = { ...untypedItems.properties, tags: { type: 'array', items: {} } };
    const typedItems = structuredClone(response);
    typedItems.properties = {
      ...typedItems.properties,
      tags: { type: 'array', items: { type: 'string' } },
    };
    const noItems = structuredClone(response);
    noItems.properties = { ...noItems.properties, tags: { type: 'array' } as never };
    expect(contractBreaks(shaped(request, typedItems), shaped(request, noItems))).toEqual([
      'POST /orders: response 200 body.tags no longer types its items',
    ]);
    expect(contractBreaks(shaped(request, typedItems), shaped(request, untypedItems))).toEqual([
      'POST /orders: response 200 body.tags[] no longer has a type (was string)',
    ]);
  });

  it('passes when there is no base contract yet', () => {
    expect(contractProblems(undefined, base)).toEqual([]);
  });
});
