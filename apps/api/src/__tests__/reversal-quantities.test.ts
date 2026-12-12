import { describe, expect, it } from 'vitest';
import { reservedQuantities } from '../modules/inventory/reversal-quantities.js';

describe('Stock and Purchase Order quantities over time', () => {
  it('reserves the peak overlapping balance and nets same-day movements', () => {
    const reserved = reservedQuantities('2026-01-01', [
      { id: 'a', quantity: '1.0037', posted: '2026-01-02', reversed: '2026-01-05' },
      { id: 'a', quantity: '1.0037', posted: '2026-01-05', reversed: '2026-01-10' },
      { id: 'a', quantity: '0.0001', posted: '2026-01-03', reversed: '2026-01-06' },
      { id: 'b', quantity: '1', posted: '2026-01-03', reversed: '2026-01-03' },
    ]);

    expect(reserved).toEqual(new Map([['a', 10038n]]));
  });

  it('does not reserve the same units twice after a later permanent issue', () => {
    const reserved = reservedQuantities('2026-01-02', [
      { id: 'a', quantity: '5', posted: '2026-01-01', reversed: '2026-01-03' },
      { id: 'a', quantity: '4', posted: '2026-01-04', reversed: null },
      { id: 'b', quantity: '1', posted: '2026-01-01', reversed: '2026-01-02' },
    ]);

    expect(reserved).toEqual(new Map([['a', 10000n]]));
  });
});
