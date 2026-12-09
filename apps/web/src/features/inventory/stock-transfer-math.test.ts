import { describe, expect, it } from 'vitest';
import { onHandAt, previewTransfer } from './stock-transfer-math';

describe('stock transfer preview', () => {
  it('shows before and after for both locations', () => {
    expect(previewTransfer(12, 0, 5)).toEqual({
      fromBefore: 12,
      fromAfter: 7,
      toBefore: 0,
      toAfter: 5,
      exceedsAvailable: false,
    });
  });

  it('blocks a quantity above what the source holds', () => {
    expect(previewTransfer(3, 0, 4).exceedsAvailable).toBe(true);
    expect(previewTransfer(3, 0, 3).exceedsAvailable).toBe(false);
  });

  it('treats empty or invalid qty as zero movement', () => {
    expect(previewTransfer(3, 1, Number.NaN)).toMatchObject({ fromAfter: 3, toAfter: 1, exceedsAvailable: false });
  });

  it('reads on-hand per product and location, zero when absent', () => {
    const rows = [{ productId: 'p', warehouseId: 'w1', qty: 12 }];

    expect(onHandAt(rows, 'p', 'w1')).toBe(12);
    expect(onHandAt(rows, 'p', 'w2')).toBe(0);
  });
});
