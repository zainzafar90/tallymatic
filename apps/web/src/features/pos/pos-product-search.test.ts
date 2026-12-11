import { describe, expect, it } from 'vitest';
import type { SearchProductHit } from '../masters/masters-search.api';
import { findExactBarcodeHit, pickHandheldHit, searchCachedProducts } from './pos-product-search';

function product(id: string, name: string, code: string, stockOnHand = 5): SearchProductHit {
  return { id, name, code, sku: null, stockOnHand, salePrice: 100 } as unknown as SearchProductHit;
}

const charger = product('p1', 'Fast Charger 35W', 'ACC-35W');
const cable = product('p2', 'Charger Cable', 'ACC-CBL');
const panel = product('p3', 'iPhone 13 Panel', 'PNL-13', 0);

describe('findExactBarcodeHit', () => {
  it('matches code case-insensitively and ignores blank terms', () => {
    expect(findExactBarcodeHit([charger, cable], 'acc-cbl')).toBe(cable);
    expect(findExactBarcodeHit([charger], '  ')).toBeUndefined();
  });
});

describe('pickHandheldHit', () => {
  it('adds on an exact code or a single result, never on an ambiguous name', () => {
    expect(pickHandheldHit([charger, cable], 'ACC-35W')).toBe(charger);
    expect(pickHandheldHit([cable], 'cable')).toBe(cable);
    expect(pickHandheldHit([charger, cable], 'charger')).toBeUndefined();
  });
});

describe('searchCachedProducts', () => {
  it('searches cached pages by name or code, drops duplicates and out-of-stock items', () => {
    const hits = searchCachedProducts([[charger, panel], [charger, cable]], 'charger', 10);

    expect(hits.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(searchCachedProducts([[panel]], 'panel', 10)).toEqual([]);
    expect(searchCachedProducts([[charger, cable]], 'acc', 1)).toHaveLength(1);
    expect(searchCachedProducts([[charger]], ' ', 10)).toEqual([]);
  });
});
