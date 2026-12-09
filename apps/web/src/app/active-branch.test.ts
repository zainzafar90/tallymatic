import { describe, expect, it } from 'vitest';
import { readStoredBranchId, resolveActiveBranch, writeStoredBranchId, type BranchOption } from './active-branch';

const branch = (id: string): BranchOption => ({ id, code: id, name: id, address: null, phone: null, isDefault: false });

describe('active branch', () => {
  it('drops a stored id that is not in the list or when only one branch exists', () => {
    expect(resolveActiveBranch('b', [branch('a'), branch('b')])?.id).toBe('b');
    expect(resolveActiveBranch('x', [branch('a'), branch('b')])).toBeNull();
    expect(resolveActiveBranch('a', [branch('a')])).toBeNull();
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
