import { describe, expect, it } from 'vitest';
import { readStoredBranchId, resolveActiveBranch, resolvePostingBranchId, writeStoredBranchId, type BranchOption } from './active-branch';

const branch = (id: string): BranchOption => ({ id, code: id, name: id, address: null, phone: null, isDefault: false });

describe('active branch', () => {
  it('keeps a valid stored id and sends no branch when only one exists', () => {
    expect(resolveActiveBranch('b', [branch('a'), branch('b')])?.id).toBe('b');
    expect(resolveActiveBranch('a', [branch('a')])).toBeNull();
    expect(resolveActiveBranch(null, [])).toBeNull();
  });

  it('falls back to the default branch when nothing valid is stored in a multi-branch org', () => {
    const main = { ...branch('main'), isDefault: true };

    expect(resolveActiveBranch(null, [branch('a'), main])?.id).toBe('main');
    expect(resolveActiveBranch('gone', [branch('a'), main])?.id).toBe('main');
    expect(resolveActiveBranch(null, [branch('a'), branch('b')])?.id).toBe('a');
  });

  it('survives throwing storage', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const broken = { getItem: blocked, setItem: blocked, removeItem: blocked };

    expect(readStoredBranchId('org', broken)).toBeNull();
    expect(() => writeStoredBranchId('org', 'b', broken)).not.toThrow();
    expect(() => writeStoredBranchId('org', null, broken)).not.toThrow();
  });
});

describe('resolvePostingBranchId', () => {
  it('keeps the saved branch while the branch list is still loading', () => {
    expect(resolvePostingBranchId(null, 'shop2', false)).toBe('shop2');
  });

  it('uses the resolved branch once loaded', () => {
    expect(resolvePostingBranchId(branch('shop2'), 'shop2', true)).toBe('shop2');
  });

  it('sends no branch for a single-branch org', () => {
    expect(resolvePostingBranchId(null, null, true)).toBeNull();
    expect(resolvePostingBranchId(null, 'stale', true)).toBeNull();
  });
});
