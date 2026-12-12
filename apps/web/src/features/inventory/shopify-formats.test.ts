import { describe, expect, it } from 'vitest';
import { parseShopifySnapshot } from './shopify-snapshot';
import { compareShopifyStock } from './shopify-stock';

const header = 'SKU,Location,Available (not editable),On hand (current),On hand (new)\n';
const product = { sku: '007', onHand: '18.0000', code: 'P', name: 'Sample', unit: 'PC' };

function read(text: string) {
  return parseShopifySnapshot(new TextEncoder().encode(text));
}

describe('Shopify inventory CSV formats', () => {
  it('compares current on hand only and never substitutes Available or a proposed change', () => {
    const snapshot = read(header + '007,East,10,18,30\n008,East,1,,4\n009,East,0,Not stocked,10');
    const rows = snapshot.select('East') ?? [];

    expect(snapshot.basis).toBe('onHand');
    expect(compareShopifyStock(rows, [product])).toMatchObject([
      { quantity: '18', status: 'matched', difference: '0' },
      { status: 'missingQuantity', difference: null },
      { status: 'notStocked', difference: null },
    ]);
  });

  it.each(['Available', 'Available (not editable)'])('treats %s in long format as a different basis', column => {
    const snapshot = read('SKU,Location,' + column + '\n007,East,10\n007,West,18');

    for (const location of snapshot.locations) {
      const rows = snapshot.select(location) ?? [];

      expect(compareShopifyStock(rows, [product])).toMatchObject([{ status: 'availableOnly', difference: null }]);
    }
  });

  it('reads the chosen Available column and ignores variant and shipping metadata', () => {
    const snapshot = read('Handle,Title,Option1 Value,Option 2 Name,SKU,HS Code,COO,East,"West, Main"\n' +
      'sample,"Item, Red",Red,,007,,,13,0\nsecond,Second,,,,,,0,Not stocked');

    expect(snapshot.locations).toEqual(['East', 'West, Main']);
    expect(snapshot.basis).toBe('available');
    expect(compareShopifyStock(snapshot.select('West, Main') ?? [], [product])).toMatchObject([
      { status: 'availableOnly', quantity: '0', difference: null }, { status: 'missingSku' },
    ]);
    expect(snapshot.select('East')?.[0]?.quantity).toBe('13');
    expect(snapshot.select('missing')).toBeNull();
  });

  it.each([
    'SKU,Location,On hand (new)\n007,East,4',
    'SKU,Location,On hand (current),On hand (current)\n007,East,4,4',
    'SKU,Location,Available,Available (not editable)\n007,East,4,4',
    'Handle,Title,East\nsample,item,4',
    'SKU,East,east\n007,4,4',
    'SKU,On hand (current),On hand (new)\n007,4,4',
  ])('does not silently map ambiguous columns %#', csv => {
    expect(() => read(csv)).toThrow();
  });

  it('keeps only the selected 3,400 variants from a multi-megabyte file across three Locations', () => {
    const title = 'Cotton'.repeat(35);
    const samples = Array.from({ length: 3400 }, (_, i) =>
      ['East', 'West', 'North'].map(place => [title, i, place, 12, 15, ''].join(',')).join('\n'));
    const csv = 'Title,' + header + samples.join('\n');

    expect(csv.length).toBeGreaterThan(2 * 1024 * 1024);

    const snapshot = read(csv);

    expect(snapshot.total).toBe(10_200);
    expect(snapshot.select('East')).toHaveLength(3400);
    expect(snapshot.select('North')?.at(-1)).toMatchObject({ record: 10_201, sku: '3399', quantity: '15' });
  });

  it('limits the selected location independently and counts UTF-8 bytes', () => {
    const many = read(header + '007,East,1,1,\n'.repeat(50_001) + '007,West,1,1,');

    expect(many.select('East')).toBeNull();
    expect(many.select('West')).toHaveLength(1);
    expect(() => read('آ'.repeat(7_500_001))).toThrow('shopify.tooLarge');
  });
});
