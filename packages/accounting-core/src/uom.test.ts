import { describe, expect, it } from 'vitest';
import { convertBaseToUomQty, convertQtyToBaseUnits } from './uom.js';

describe('Multi-UOM rational conversion', () => {
  it('converts cartons and fractional boxes cleanly to 4dp base units', () => {
    expect(convertQtyToBaseUnits(2, 12)).toBe(24);
    expect(convertQtyToBaseUnits(0.5, 12)).toBe(6);
    expect(convertQtyToBaseUnits(1.25, 24)).toBe(30);
    expect(convertBaseToUomQty(30, 12)).toBe(2.5);
  });

  it('rejects non-positive quantities or factors', () => {
    expect(() => convertQtyToBaseUnits(0, 12)).toThrow();
    expect(() => convertQtyToBaseUnits(2, 0)).toThrow();
  });
});
