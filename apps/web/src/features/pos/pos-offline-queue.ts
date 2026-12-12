import type { PosCheckoutPayload } from './pos.api';

export interface QueuedPosOrder {
  clientOfflineId: string;
  queuedAt: string;
  payload: PosCheckoutPayload;
  summaryTotal: number;
  branchId?: string | null;
  failedMessage?: string;
  reviewPrices?: boolean;
}

export type PosQueueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export interface PosOfflineQueue {
  enqueue(order: QueuedPosOrder): void;
  list(): QueuedPosOrder[];
  remove(clientOfflineId: string): void;
  markFailed(clientOfflineId: string, message: string, reviewPrices?: boolean): void;
}

export function posQueuePrefix(orgId: string, userId: string): string {
  return `tezaccount_pos_offline_v3:${orgId}:${userId}:`;
}

function parseQueuedOrder(raw: string | null): QueuedPosOrder | null {
  try {
    const parsed = JSON.parse(raw ?? 'null') as QueuedPosOrder | null;

    return parsed && typeof parsed.clientOfflineId === 'string' && parsed.payload ? parsed : null;
  } catch {
    return null;
  }
}

function migrateArrayQueue(storage: PosQueueStorage, orgId: string, userId: string, prefix: string): void {
  const arrayKey = `tezaccount_pos_offline_queue_v3:${orgId}:${userId}`;

  try {
    const parsed: unknown = JSON.parse(storage.getItem(arrayKey) ?? 'null');

    if (parsed === null) {
      return;
    }

    for (const item of Array.isArray(parsed) ? parsed : []) {
      const order = parseQueuedOrder(JSON.stringify(item));

      if (order && storage.getItem(`${prefix}${order.clientOfflineId}`) === null) {
        storage.setItem(`${prefix}${order.clientOfflineId}`, JSON.stringify(order));
      }
    }

    storage.removeItem(arrayKey);
  } catch {
    /* Unreadable array stays for later retry */
  }
}

export function createPosOfflineQueue(
  orgId: string,
  userId: string,
  storage: PosQueueStorage = window.localStorage
): PosOfflineQueue {
  const prefix = posQueuePrefix(orgId, userId);
  const keyOf = (id: string) => `${prefix}${id}`;

  migrateArrayQueue(storage, orgId, userId, prefix);

  function list(): QueuedPosOrder[] {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
      (k): k is string => k !== null && k.startsWith(prefix)
    );
    const orders = keys.map((k) => parseQueuedOrder(storage.getItem(k)));

    return orders
      .filter((o): o is QueuedPosOrder => o !== null)
      .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt) || a.clientOfflineId.localeCompare(b.clientOfflineId));
  }

  return {
    list,
    enqueue: (order) => storage.setItem(keyOf(order.clientOfflineId), JSON.stringify(order)),
    remove: (id) => storage.removeItem(keyOf(id)),
    markFailed: (id, message, reviewPrices) => {
      const current = parseQueuedOrder(storage.getItem(keyOf(id)));

      if (current) {
        storage.setItem(keyOf(id), JSON.stringify({ ...current, failedMessage: message, reviewPrices }));
      }
    },
  };
}
