// Isolation test kit (ARCHITECTURE §3, GUARDRAILS §2.3). Businesses A and B; for every repository
// function and every route, A must not read, list, update or delete B's rows. The answer is "not
// found" (a route returns 404, not 403), so that existence does not leak.
//
// Each matrix entry is an IsolationCase. describeIsolation() turns it into three tests:
//   - A reaches its own resource (the positive control: a case that can never succeed proves
//     nothing, QUALITY §1 rule 2);
//   - A cannot reach B's resource, and B's resource is intact afterwards;
//   - B cannot reach A's resource.
//
// Coverage is checked by real calls, not by names in a list (ENGINEERING-LESSONS #7): wrap the
// module under test with trackCalls() and let the cases call through the wrapper, then
// assertMatrixCovers() compares what was registered with what was actually called. For routes, the
// API's tests (P0-09 onwards) must feed in the route that served each request the same way, and
// their `act` maps 404 to 'not_found'; the kit itself does not look at status codes.
import { describe, it } from 'vitest';

/** What an action achieved on the target: reached it, or found nothing. Anything else throws. */
export type Reach = 'ok' | 'not_found';

export interface IsolationCase<F, R> {
  /** The repository function or route under test, e.g. `getBusiness` or `GET /v1/items/:id`. */
  readonly name: string;
  /** Creates (or finds) a resource owned by `owner`. Called afresh for every test. */
  prepare(owner: F): Promise<R>;
  /** Calls the function or route as `actor` on `target`, and reports whether it reached it. */
  act(actor: F, target: R): Promise<Reach>;
  /** After a refused attempt: checks, from the owner's side, that `target` is unchanged. */
  intact?(owner: F, target: R): Promise<void>;
}

/**
 * Builds a matrix entry: the resource type is checked here, then erased so that cases with
 * different resource types fit in one matrix. Safe, because the kit hands `act` and `intact` only
 * what this case's own `prepare` returned.
 */
export function isolationCase<F, R>(c: IsolationCase<F, R>): IsolationCase<F, unknown> {
  return c;
}

export interface TenantPair<F> {
  readonly a: F;
  readonly b: F;
}

/** The positive control: `actor` reaches a resource it owns. */
export async function checkOwnReach<F, R>(c: IsolationCase<F, R>, actor: F): Promise<void> {
  const target = await c.prepare(actor);
  const reach = await c.act(actor, target);
  if (reach !== 'ok') {
    throw new Error(`${c.name}: a business could not reach its own resource (got ${reach})`);
  }
}

/** The isolation check: `actor` does not reach a resource of `owner`, which stays intact. */
export async function checkCrossReach<F, R>(
  c: IsolationCase<F, R>,
  actor: F,
  owner: F,
): Promise<void> {
  const target = await c.prepare(owner);
  const reach = await c.act(actor, target);
  if (reach !== 'not_found') {
    throw new Error(`${c.name}: a business reached another business's resource (got ${reach})`);
  }
  await c.intact?.(owner, target);
}

/** Registers the three isolation tests for every case. `pair` is read inside the tests only. */
export function describeIsolation<F>(
  title: string,
  pair: () => TenantPair<F>,
  cases: readonly IsolationCase<F, unknown>[],
): void {
  describe(title, () => {
    const names = new Set<string>();
    for (const c of cases) {
      if (names.has(c.name)) throw new Error(`duplicate isolation case: ${c.name}`);
      names.add(c.name);
      it(`${c.name}: A reaches its own resource`, async () => {
        await checkOwnReach(c, pair().a);
      });
      it(`${c.name}: A cannot reach B's resource, which stays intact`, async () => {
        const { a, b } = pair();
        await checkCrossReach(c, a, b);
      });
      it(`${c.name}: B cannot reach A's resource, which stays intact`, async () => {
        const { a, b } = pair();
        await checkCrossReach(c, b, a);
      });
    }
  });
}

/**
 * Wraps every function of `module` so that calls through `api` are recorded by name. Use the
 * wrapper inside the cases; the recorded names prove which functions the matrix really called.
 */
export function trackCalls<M extends object>(module: M): { api: M; called: ReadonlySet<string> } {
  const called = new Set<string>();
  const api: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(module)) {
    api[name] =
      typeof value === 'function'
        ? (...args: unknown[]): unknown => {
            called.add(name);
            return (value as (...a: unknown[]) => unknown)(...args);
          }
        : value;
  }
  return { api: api as M, called };
}

/**
 * Fails unless every registered function or route was called by the matrix, or is exempt with a
 * reason. Also fails on stale exemptions: an exempt name that is not registered, or that the
 * matrix calls anyway.
 */
export function assertMatrixCovers(
  registered: Iterable<string>,
  called: ReadonlySet<string>,
  exempt: Readonly<Record<string, string>> = {},
): void {
  const all = new Set(registered);
  const problems: string[] = [];
  for (const name of all) {
    if (!called.has(name) && !(name in exempt)) {
      problems.push(`${name}: registered but never called by the isolation matrix`);
    }
  }
  for (const [name, reason] of Object.entries(exempt)) {
    if (!all.has(name)) problems.push(`${name}: exempt but not registered (stale exemption)`);
    else if (called.has(name)) problems.push(`${name}: exempt but called (stale exemption)`);
    if (reason.trim() === '') problems.push(`${name}: exemption without a reason`);
  }
  for (const name of called) {
    if (!all.has(name)) problems.push(`${name}: called but not registered`);
  }
  if (problems.length > 0) {
    throw new Error(`isolation matrix coverage:\n  ${problems.join('\n  ')}`);
  }
}
