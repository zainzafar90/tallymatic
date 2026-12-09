import type { PosCheckoutPayload } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';

export interface PosCheckoutDraft {
  customerId: string;
  bankAccountCode: string;
  paymentMode: string;
  taxRatePct: number;
  discountType: 'amount' | 'pct';
  discountValue: string;
  tendered: string;
}

export interface SubmittedPosSale {
  payload: PosCheckoutPayload;
  summaryTotal: number;
}

export interface PersistedPosCart {
  cart: PosCartLine[];
  clientOfflineId: string | null;
  draft: PosCheckoutDraft;
  submitted: SubmittedPosSale | null;
}

export const EMPTY_POS_DRAFT: PosCheckoutDraft = {
  customerId: '',
  bankAccountCode: '',
  paymentMode: 'cash',
  taxRatePct: 0,
  discountType: 'amount',
  discountValue: '',
  tendered: '',
};

const EMPTY: PersistedPosCart = { cart: [], clientOfflineId: null, draft: EMPTY_POS_DRAFT, submitted: null };

export function posCartStorageKey(orgId: string): string {
  return `tallymatic_pos_cart_v2:${orgId}`;
}

export function loadPosCart(orgId: string, storage: Pick<Storage, 'getItem'> = window.sessionStorage): PersistedPosCart {
  try {
    const parsed = JSON.parse(storage.getItem(posCartStorageKey(orgId)) ?? 'null') as Partial<PersistedPosCart> | null;

    if (!parsed || !Array.isArray(parsed.cart)) {
      return EMPTY;
    }

    return {
      cart: parsed.cart,
      clientOfflineId: parsed.clientOfflineId ?? null,
      draft: { ...EMPTY_POS_DRAFT, ...parsed.draft },
      submitted: parsed.submitted?.payload ? parsed.submitted : null,
    };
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
