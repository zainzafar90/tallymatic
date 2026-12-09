import { describe, expect, it } from 'vitest';
import { readStoredBranchId, resolveActiveBranch, writeStoredBranchId, type BranchOption } from './active-branch';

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
