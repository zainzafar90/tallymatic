import { describe, expect, it } from 'vitest';
import { attemptFor, exceedsCombinedStock, type TransferAttempts } from './stock-transfer-plan';

const rows = [{ productId: 'p', warehouseId: 'w1', qty: 10 }];
const draft = { today: '2026-12-09', fromId: 'w1', toId: 'w2', notes: '' };
const line = (key: string, qty: string) => ({ key, productId: 'p', qty });

describe('exceedsCombinedStock', () => {
  it('blocks two lines of the same product that together exceed stock', () => {
    expect(exceedsCombinedStock([line('a', '6'), line('b', '6')], rows, 'w1', new Map())).toBe(true);
    expect(exceedsCombinedStock([line('a', '6'), line('b', '4')], rows, 'w1', new Map())).toBe(false);
  });

  it('skips lines that already have a pending attempt', () => {
    const attempts: TransferAttempts = new Map();

    attemptFor(attempts, line('a', '6'), draft);

    expect(exceedsCombinedStock([line('a', '6'), line('b', '6')], rows, 'w1', attempts)).toBe(false);
  });
});

describe('attemptFor', () => {
  it('replays the first payload exactly even if the line or draft changed', () => {
    const attempts: TransferAttempts = new Map();
    const first = attemptFor(attempts, line('a', '6'), draft);
    const replay = attemptFor(attempts, line('a', '9'), { ...draft, today: '2026-12-10', notes: 'x' });

    expect(replay).toBe(first);
    expect(replay).toMatchObject({ qty: 6, transferDate: '2026-12-09', idempotencyKey: 'a' });
  });
});
