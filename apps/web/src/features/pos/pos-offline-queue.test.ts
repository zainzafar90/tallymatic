import { beforeEach, describe, expect, it } from 'vitest';
import { stubBrowserStorage } from './pos-memory-storage';
import { adoptLegacyPosOrder, discardLegacyPosOrder, listLegacyPosOrders, LEGACY_POS_QUEUE_KEY } from './pos-offline-legacy';
import { createPosOfflineQueue, type QueuedPosOrder } from './pos-offline-queue';

function order(id: string): QueuedPosOrder {
  return {
    clientOfflineId: id,
    queuedAt: '2026-12-09T00:00:00Z',
    summaryTotal: 10,
    payload: { saleDate: '2026-12-09', paymentMode: 'cash', clientOfflineId: id, lines: [] },
  };
}

beforeEach(() => {
  stubBrowserStorage();
});

describe('pos offline queue', () => {
  it('keeps separate queues per org and user', () => {
    createPosOfflineQueue('o1', 'u1').enqueue(order('a'));

    expect(createPosOfflineQueue('o1', 'u2').list()).toEqual([]);
    expect(createPosOfflineQueue('o2', 'u1').list()).toEqual([]);
    expect(createPosOfflineQueue('o1', 'u1').list()).toHaveLength(1);
  });

  it('stores each sale under its own key so tabs never overwrite each other', () => {
    const tabA = createPosOfflineQueue('o1', 'u1');
    const tabB = createPosOfflineQueue('o1', 'u1');

    tabA.enqueue(order('a'));
    tabB.enqueue(order('b'));
    tabA.enqueue(order('a'));

    expect(window.localStorage.getItem('tezaccount_pos_offline_v3:o1:u1:b')).not.toBeNull();
    expect(tabB.list().map((i) => i.clientOfflineId).sort()).toEqual(['a', 'b']);
  });

  it('does not mix an org prefix with another org that shares it', () => {
    createPosOfflineQueue('o1', 'u1').enqueue(order('a'));

    expect(createPosOfflineQueue('o1', 'u').list()).toEqual([]);
  });

  it('marks failures with the server message and removes synced items', () => {
    const queue = createPosOfflineQueue('o1', 'u1');

    queue.enqueue(order('a'));
    queue.enqueue(order('b'));
    queue.markFailed('a', 'Insufficient stock');
    queue.remove('b');

    expect(queue.list()).toEqual([{ ...order('a'), failedMessage: 'Insufficient stock' }]);
  });
});

describe('pos offline queue branch', () => {
  it('keeps the branch a sale was rung up at and leaves legacy sales without one', () => {
    const queue = createPosOfflineQueue('o1', 'u1');

    queue.enqueue({ ...order('a'), branchId: 'branch-2' });
    queue.enqueue(order('b'));

    const byId = new Map(queue.list().map((i) => [i.clientOfflineId, i.branchId]));

    expect(byId.get('a')).toBe('branch-2');
    expect(byId.get('b')).toBeUndefined();
  });
});

describe('intermediate v3 array queue', () => {
  it('moves array entries for this org and user into per-sale keys and deletes the array', () => {
    const arrayKey = 'tezaccount_pos_offline_queue_v3:o1:u1';

    window.localStorage.setItem(arrayKey, JSON.stringify([order('x'), order('y')]));

    const queue = createPosOfflineQueue('o1', 'u1');

    expect(queue.list().map((i) => i.clientOfflineId)).toEqual(['x', 'y']);
    expect(window.localStorage.getItem(arrayKey)).toBeNull();
  });
});

describe('legacy v2 pos queue', () => {
  beforeEach(() => {
    window.localStorage.setItem(LEGACY_POS_QUEUE_KEY, JSON.stringify([order('old1'), order('old2')]));
  });

  it('lists old entries without syncing or moving them', () => {
    expect(listLegacyPosOrders().map((i) => i.clientOfflineId)).toEqual(['old1', 'old2']);
    expect(createPosOfflineQueue('o1', 'u1').list()).toEqual([]);
  });

  it('moves one entry to this business only when adopted', () => {
    const queue = createPosOfflineQueue('o1', 'u1');

    adoptLegacyPosOrder(queue, 'old1');

    expect(queue.list().map((i) => i.clientOfflineId)).toEqual(['old1']);
    expect(listLegacyPosOrders().map((i) => i.clientOfflineId)).toEqual(['old2']);
  });

  it('discards one entry and clears the key when none are left', () => {
    discardLegacyPosOrder('old1');
    discardLegacyPosOrder('old2');

    expect(window.localStorage.getItem(LEGACY_POS_QUEUE_KEY)).toBeNull();
  });
});
