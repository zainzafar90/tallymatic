import { describe, expect, it } from 'vitest';
import type { SearchProductHit } from '../masters/masters-search.api';
import { addCartLine, changeCartLineQty, removeCartLine } from './pos-cart-lines';

const charger = { id: 'p1', name: 'Charger', salePrice: 2000 } as SearchProductHit;
const battery = { id: 'p2', name: 'Battery', salePrice: 2500 } as SearchProductHit;

describe('pos cart lines', () => {
  it('adds a new line, then increases qty for the same product', () => {
    const once = addCartLine([], charger, 1);
    const twice = addCartLine(once, charger, 3);

    expect(once).toEqual([{ productId: 'p1', name: 'Charger', unitPrice: 2000, qty: 1 }]);
    expect(twice).toEqual([{ productId: 'p1', name: 'Charger', unitPrice: 2000, qty: 4 }]);
  });

  it('never adds less than one whole unit', () => {
    expect(addCartLine([], charger, 0)[0]?.qty).toBe(1);
    expect(addCartLine([], charger, 2.7)[0]?.qty).toBe(2);
  });

  it('drops a line when its qty reaches zero and removes lines by product', () => {
    const cart = addCartLine(addCartLine([], charger, 1), battery, 2);

    expect(changeCartLineQty(cart, 'p1', -1).map((l) => l.productId)).toEqual(['p2']);
    expect(changeCartLineQty(cart, 'p2', -1).find((l) => l.productId === 'p2')?.qty).toBe(1);
    expect(removeCartLine(cart, 'p2').map((l) => l.productId)).toEqual(['p1']);
  });
});
