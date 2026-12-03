// The isolation kit must fail on a planted leak, on a case that can never succeed, and on matrix
// gaps. No database: the cases here are fakes.
import { describe, expect, it } from 'vitest';
import {
  assertMatrixCovers,
  checkCrossReach,
  checkOwnReach,
  isolationCase,
  trackCalls,
  type Reach,
} from '../src/testing/isolation.js';

interface Biz {
  id: string;
}
const A: Biz = { id: 'a' };
const B: Biz = { id: 'b' };

/** A fake repository: `leaky` returns any business's row, `safe` only the actor's own. */
const fake = (leaky: boolean) =>
  isolationCase<Biz, Biz>({
    name: leaky ? 'leaky' : 'safe',
    prepare: (owner) => Promise.resolve(owner),
    act: (actor, target): Promise<Reach> =>
      Promise.resolve(leaky || actor.id === target.id ? 'ok' : 'not_found'),
  });

describe('isolation kit checks', () => {
  it('passes a repository that keeps tenants apart', async () => {
    await expect(checkOwnReach(fake(false), A)).resolves.toBeUndefined();
    await expect(checkCrossReach(fake(false), A, B)).resolves.toBeUndefined();
  });

  it('fails a planted cross-tenant leak', async () => {
    await expect(checkCrossReach(fake(true), A, B)).rejects.toThrow(
      /leaky: a business reached another business's resource/,
    );
  });

  it('fails a case that cannot reach even its own resource (no vacuous pass)', async () => {
    const never = isolationCase<Biz, Biz>({
      name: 'never',
      prepare: (owner) => Promise.resolve(owner),
      act: () => Promise.resolve('not_found'),
    });
    await expect(checkOwnReach(never, A)).rejects.toThrow(/never: .* its own resource/);
  });

  it("runs the intact check on the owner's resource after a refused attempt", async () => {
    const seen: string[] = [];
    const c = isolationCase<Biz, Biz>({
      name: 'with-intact',
      prepare: (owner) => Promise.resolve(owner),
      act: (actor, target) => Promise.resolve(actor.id === target.id ? 'ok' : 'not_found'),
      intact: (owner, target) => {
        seen.push(`${owner.id}:${target.id}`);
        return Promise.reject(new Error('changed'));
      },
    });
    await expect(checkCrossReach(c, A, B)).rejects.toThrow('changed');
    expect(seen).toEqual(['b:b']);
  });
});

describe('matrix coverage', () => {
  it('records calls made through the tracked wrapper only', () => {
    const mod = { one: () => 1, two: () => 2, constant: 3 };
    const { api, called } = trackCalls(mod);
    expect(api.one()).toBe(1);
    mod.two();
    expect([...called]).toEqual(['one']);
    expect(api.constant).toBe(3);
  });

  it('passes when every registered name is called or exempt with a reason', () => {
    expect(() => {
      assertMatrixCovers(['a', 'b'], new Set(['a']), { b: 'reason' });
    }).not.toThrow();
  });

  it('fails when a registered name is never called', () => {
    expect(() => {
      assertMatrixCovers(['a', 'b'], new Set(['a']));
    }).toThrow(/b: registered but never called/);
  });

  it('fails on a stale exemption', () => {
    expect(() => {
      assertMatrixCovers(['a'], new Set(['a']), { gone: 'reason' });
    }).toThrow(/gone: exempt but not registered/);
    expect(() => {
      assertMatrixCovers(['a'], new Set(['a']), { a: 'reason' });
    }).toThrow(/a: exempt but called/);
  });

  it('fails on an exemption without a reason', () => {
    expect(() => {
      assertMatrixCovers(['a', 'b'], new Set(['a']), { b: ' ' });
    }).toThrow(/b: exemption without a reason/);
  });

  it('fails when the matrix calls a name that is not registered', () => {
    expect(() => {
      assertMatrixCovers(['a'], new Set(['a', 'extra']));
    }).toThrow(/extra: called but not registered/);
  });
});
