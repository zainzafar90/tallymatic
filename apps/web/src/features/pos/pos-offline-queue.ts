import type { PosCheckoutPayload } from './pos.api';

export interface QueuedPosOrder {
  clientOfflineId: string;
  queuedAt: string;
  payload: PosCheckoutPayload;
  summaryTotal: number;
  failedMessage?: string;
}

export interface PosQueueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PosOfflineQueue {
  enqueue(order: QueuedPosOrder): void;
  list(): QueuedPosOrder[];
  remove(clientOfflineId: string): void;
  markFailed(clientOfflineId: string, message: string): void;
}

export function posQueueStorageKey(orgId: string, userId: string): string {
  return `tallymatic_pos_offline_queue_v3:${orgId}:${userId}`;
}

function readItems(storage: PosQueueStorage, key: string): QueuedPosOrder[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');

    return Array.isArray(parsed) ? (parsed as QueuedPosOrder[]) : [];
  } catch {
    return [];
  }
}

export function createPosOfflineQueue(
  orgId: string,
  userId: string,
  storage: PosQueueStorage = window.localStorage
): PosOfflineQueue {
  const key = posQueueStorageKey(orgId, userId);

  /* Re-read before every write so other tabs survive */
  function update(change: (items: QueuedPosOrder[]) => QueuedPosOrder[]): void {
    storage.setItem(key, JSON.stringify(change(readItems(storage, key))));
  }

  return {
    list: () => readItems(storage, key),
    enqueue: (order) => update((items) => [...items.filter((i) => i.clientOfflineId !== order.clientOfflineId), order]),
    remove: (id) => update((items) => items.filter((i) => i.clientOfflineId !== id)),
    markFailed: (id, message) =>
      update((items) => items.map((i) => (i.clientOfflineId === id ? { ...i, failedMessage: message } : i))),
  };
}
