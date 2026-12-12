import { describe, expect, it } from 'vitest';
import { parseShopifySnapshot } from './shopify-snapshot';
import { compareShopifyStock, type LocalStock } from './shopify-stock';

const header = 'SKU,Location,On hand (current)\n';
const location = 'Counter A';

function parse(text: string) {
  return parseShopifySnapshot(new TextEncoder().encode(text));
}

function product(sku: string | null, onHand = '2.0000', code = 'PRODUCT'): LocalStock {
  return { sku, onHand, code, name: 'Sample', unit: 'PC' };
}

describe('Shopify Stock Differences', () => {
  it('reads a quoted UTF-8 snapshot, preserving SKU, location, record number and extra columns', () => {
    const snapshot = parse('\uFEFFLocation,Title,Available,SKU\r\n"A, B","Two\nlines",3,"00""7"\r\n');

    expect(snapshot.select('A, B')).toEqual([{ sku: '00"7', location: 'A, B', quantity: '3', basis: 'available', record: 2 }]);
  });

  it.each([
    '', header, 'SKU,Available\na,4', 'SKU,Location,Available,SKU\na,b,1,c',
    header + 'a,b', header + 'a,b,1,2', header + '"a,b,1', header + '"a"b,c,1',
    header + 'a'.repeat(2_097_153),
  ])('rejects malformed or oversized CSV %#', text => {
    expect(() => parse(text)).toThrow();
  });

  it('maps only exact SKUs at the selected Location and subtracts exact base quantities', () => {
    const rows = parse(header + [
      '001,Counter A,2.1', '001,Other,7', 'Aa,Counter A,1.0001', 'A,Counter A,0',
      ' X,Counter A,1', 'X,Counter A,-1', 'Z,Counter A,99999999999999.9999',
    ].join('\n')).select(location) ?? [];
    const result = compareShopifyStock(rows, [
      product('001'), product('Aa', '1.0001'), product('a'), product('X'), product('Z', '99999999999999.9998'),
    ]);

    expect(result.map(r => [r.status, r.difference])).toEqual([
      ['different', '-0.1'], ['matched', '0'], ['unmapped', null], ['unmapped', null],
      ['different', '3'], ['different', '-0.0001'], ['missingSnapshot', null],
    ]);
  });

  it('keeps ambiguous, missing and invalid quantities separate without assuming zero', () => {
    const rows = parse(header + [
      'A,Counter A,8', 'A,Counter A,4', 'B,Counter A,0', ',Counter A,4', 'C,,2',
      'D,Counter A,', 'E,Counter A,1e3', 'F,Counter A,0.00001', 'G,Counter A,"1,000"', 'H,Counter A,0',
    ].join('\n')).select(location) ?? [];
    const result = compareShopifyStock(rows, [
      product('A'), product('B'), product('B', '1', 'OTHER'), product(null), product('H', '0'),
    ]);

    expect(result.map(r => r.status)).toEqual([
      'duplicateSnapshot', 'duplicateSnapshot', 'duplicateProduct', 'missingSku', 'missingLocation',
      'missingQuantity', 'invalidQuantity', 'invalidQuantity', 'invalidQuantity', 'matched', 'missingProductSku',
    ]);
    expect(result.filter(r => r.difference !== null)).toHaveLength(1);
  });
});
