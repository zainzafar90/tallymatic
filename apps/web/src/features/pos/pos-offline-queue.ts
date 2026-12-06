import type { PosCheckoutPayload } from './pos.api';

const STORAGE_KEY = 'tallymatic_pos_offline_queue_v2';

export interface QueuedPosOrder {
  clientOfflineId: string;
  queuedAt: string;
  payload: PosCheckoutPayload;
  summaryTotal: number;
}

export function loadOfflinePosQueue(): QueuedPosOrder[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as QueuedPosOrder[];

    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflinePosQueue(items: QueuedPosOrder[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* Ignore storage quota errors in private browsing */
  }
}
