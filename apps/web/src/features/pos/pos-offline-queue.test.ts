import { describe, expect, it } from 'vitest';
import { loadPosCart, reuseOrCreateClientOfflineId, savePosCart } from './pos-cart-storage';
import { createPosOfflineQueue, type PosQueueStorage, type QueuedPosOrder } from './pos-offline-queue';

function memoryStorage(): PosQueueStorage {
  const map = new Map<string, string>();

  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

function order(id: string): QueuedPosOrder {
  return {
    clientOfflineId: id,
    queuedAt: '2026-12-09T00:00:00Z',
    summaryTotal: 10,
    payload: { saleDate: '2026-12-09', paymentMode: 'cash', clientOfflineId: id, lines: [] },
  };
}

describe('pos offline queue', () => {
  it('keeps separate queues per org and user', () => {
    const storage = memoryStorage();

    createPosOfflineQueue('o1', 'u1', storage).enqueue(order('a'));

    expect(createPosOfflineQueue('o1', 'u2', storage).list()).toEqual([]);
    expect(createPosOfflineQueue('o2', 'u1', storage).list()).toEqual([]);
    expect(createPosOfflineQueue('o1', 'u1', storage).list()).toHaveLength(1);
  });

  it('merges enqueues from two tabs instead of overwriting', () => {
    const storage = memoryStorage();
    const tabA = createPosOfflineQueue('o1', 'u1', storage);
    const tabB = createPosOfflineQueue('o1', 'u1', storage);

    tabA.enqueue(order('a'));
    tabB.enqueue(order('b'));
    tabA.enqueue(order('a'));

    expect(tabB.list().map((i) => i.clientOfflineId).sort()).toEqual(['a', 'b']);
  });

  it('marks failures with the server message and removes synced items', () => {
    const queue = createPosOfflineQueue('o1', 'u1', memoryStorage());

    queue.enqueue(order('a'));
    queue.enqueue(order('b'));
    queue.markFailed('a', 'Insufficient stock');
    queue.remove('b');

    expect(queue.list()).toEqual([{ ...order('a'), failedMessage: 'Insufficient stock' }]);
  });
});

describe('pos cart storage', () => {
  it('restores the cart and its client id for the same org only', () => {
    const storage = memoryStorage();
    const cart = [{ productId: 'p', name: 'Cable', unitPrice: 5, qty: 2 }];

    savePosCart('o1', { cart, clientOfflineId: 'pos-1' }, storage);

    expect(loadPosCart('o1', storage)).toEqual({ cart, clientOfflineId: 'pos-1' });
    expect(loadPosCart('o2', storage)).toEqual({ cart: [], clientOfflineId: null });
  });

  it('reuses the cart id on retry and only creates one when none exists', () => {
    const first = reuseOrCreateClientOfflineId(null);

    expect(reuseOrCreateClientOfflineId(first)).toBe(first);
    expect(reuseOrCreateClientOfflineId(null)).not.toBe(first);
  });
});
