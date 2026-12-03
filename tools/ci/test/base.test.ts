import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitIn, isZeroObjectId, resolveBase } from '../src/base.js';

const git = gitIn(path.resolve(import.meta.dirname, '../../..'));
const EMPTY_TREE_SHA1 = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

describe('resolveBase()', () => {
  it('recognises the all-zero object id in SHA-1 and SHA-256 form only', () => {
    expect(isZeroObjectId('0'.repeat(40))).toBe(true);
    expect(isZeroObjectId('0'.repeat(64))).toBe(true);
    for (const ref of ['0'.repeat(39), '0'.repeat(41), 'HEAD', `1${'0'.repeat(39)}`, '']) {
      expect(isZeroObjectId(ref), ref).toBe(false);
    }
  });

  it("turns the all-zero base of a first push into git's empty tree", () => {
    expect(resolveBase('0'.repeat(40), git)).toBe(EMPTY_TREE_SHA1);
  });

  it('leaves any other ref for git to resolve, so a bad ref still fails', () => {
    expect(resolveBase('HEAD', git)).toBe('HEAD');
    expect(resolveBase('no-such-ref', git)).toBe('no-such-ref');
  });
});
