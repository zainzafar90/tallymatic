import type { PosCartLine } from './pos-cart-panel';

export interface PersistedPosCart {
  cart: PosCartLine[];
  clientOfflineId: string | null;
}

const EMPTY: PersistedPosCart = { cart: [], clientOfflineId: null };

export function posCartStorageKey(orgId: string): string {
  return `tallymatic_pos_cart_v1:${orgId}`;
}

export function loadPosCart(orgId: string, storage: Pick<Storage, 'getItem'> = window.sessionStorage): PersistedPosCart {
  try {
    const parsed = JSON.parse(storage.getItem(posCartStorageKey(orgId)) ?? 'null') as PersistedPosCart | null;

    return parsed && Array.isArray(parsed.cart) ? { cart: parsed.cart, clientOfflineId: parsed.clientOfflineId ?? null } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function savePosCart(orgId: string, value: PersistedPosCart, storage: Pick<Storage, 'setItem'> = window.sessionStorage): void {
  try {
    storage.setItem(posCartStorageKey(orgId), JSON.stringify(value));
  } catch {
    /* Storage full or blocked; cart stays in memory */
  }
}

export function reuseOrCreateClientOfflineId(current: string | null): string {
  return current ?? `pos-${crypto.randomUUID()}`;
}
