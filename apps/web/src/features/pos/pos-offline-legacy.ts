import type { PosOfflineQueue, QueuedPosOrder } from './pos-offline-queue';

export const LEGACY_POS_QUEUE_KEY = 'tezaccount_pos_offline_queue_v2';

function readLegacy(storage: Storage): QueuedPosOrder[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(LEGACY_POS_QUEUE_KEY) ?? '[]');

    return Array.isArray(parsed) ? (parsed as QueuedPosOrder[]).filter((o) => typeof o?.clientOfflineId === 'string' && o.payload) : [];
  } catch {
    return [];
  }
}

function writeLegacy(storage: Storage, items: QueuedPosOrder[]): void {
  if (items.length === 0) {
    storage.removeItem(LEGACY_POS_QUEUE_KEY);

    return;
  }

  storage.setItem(LEGACY_POS_QUEUE_KEY, JSON.stringify(items));
}

export function listLegacyPosOrders(storage: Storage = window.localStorage): QueuedPosOrder[] {
  return readLegacy(storage);
}

export function discardLegacyPosOrder(clientOfflineId: string, storage: Storage = window.localStorage): void {
  writeLegacy(storage, readLegacy(storage).filter((o) => o.clientOfflineId !== clientOfflineId));
}

export function adoptLegacyPosOrder(queue: PosOfflineQueue, clientOfflineId: string, storage: Storage = window.localStorage): void {
  const found = readLegacy(storage).find((o) => o.clientOfflineId === clientOfflineId);

  if (!found) {
    return;
  }

  const { failedMessage: _dropped, ...fresh } = found;

  queue.enqueue(fresh);
  discardLegacyPosOrder(clientOfflineId, storage);
}
