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
    head.paths['/items/{id}'] = { ...head.paths['/items/{id}'], get: op(['200']) };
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
      'PATCH /items/{id}: body field note is now required',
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

  it('passes when there is no base contract yet', () => {
    expect(contractProblems(undefined, base)).toEqual([]);
  });
});
