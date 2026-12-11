import { describe, expect, it } from 'vitest';
import {
  buildOrderedCategoryTree,
  isCategoryDescendant,
  suggestOctalCategorySplits,
} from '@tezaccount/shared';

describe('Wave 4A: shared category tree helpers', () => {
  it('orders multi-level trees in pre-order and computes full breadcrumb paths', () => {
    const ordered = buildOrderedCategoryTree([
      { id: 'c3', name: '15 Pro', parentId: 'c2', path: '/c1/c2/c3/', depth: 2, status: 'active' },
      { id: 'c1', name: 'Glass Protector', parentId: null, path: '/c1/', depth: 0, status: 'active' },
      { id: 'c2', name: 'iPhone', parentId: 'c1', path: '/c1/c2/', depth: 1, status: 'active' },
      { id: 'b1', name: 'Battery', parentId: null, path: '/b1/', depth: 0, status: 'active' },
      { id: 'b2', name: 'Original', parentId: 'b1', path: '/b1/b2/', depth: 1, status: 'active' },
      { id: 'c4', name: 'Original', parentId: 'c1', path: '/c1/c4/', depth: 1, status: 'active' },
    ]);

    expect(ordered.map((c) => c.fullPathName)).toEqual([
      'Battery',
      'Battery › Original',
      'Glass Protector',
      'Glass Protector › iPhone',
      'Glass Protector › iPhone › 15 Pro',
      'Glass Protector › Original',
    ]);
    expect(isCategoryDescendant({ id: 'c3', path: '/c1/c2/c3/' }, { id: 'c1', path: '/c1/' })).toBe(true);
    expect(isCategoryDescendant({ id: 'b2', path: '/b1/b2/' }, { id: 'c1', path: '/c1/' })).toBe(false);
  });

  it('detects opt-in Octal colon/dash flat names on active root categories only', () => {
    const suggestions = suggestOctalCategorySplits([
      { id: '1', name: 'Glass Protector : MEIBO Glass', parentId: null, status: 'active' },
      { id: '2', name: 'Battery - Power Up', parentId: null, status: 'active' },
      { id: '3', name: 'Chargers', parentId: null, status: 'active' },
      { id: '4', name: 'Already : Nested', parentId: '3', status: 'active' },
      { id: '5', name: 'Old : Archived', parentId: null, status: 'inactive' },
    ]);

    expect(suggestions).toEqual([
      {
        categoryId: '2',
        originalName: 'Battery - Power Up',
        segments: ['Battery', 'Power Up'],
        previewPath: 'Battery › Power Up',
      },
      {
        categoryId: '1',
        originalName: 'Glass Protector : MEIBO Glass',
        segments: ['Glass Protector', 'MEIBO Glass'],
        previewPath: 'Glass Protector › MEIBO Glass',
      },
    ]);
  });
});
