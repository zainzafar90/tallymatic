import type { PosCheckoutPayload } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';
import type { PosCheckoutDraft } from './pos-cart-storage';

export function buildPosCheckoutPayload(
  draft: PosCheckoutDraft,
  cart: PosCartLine[],
  saleDate: string,
  clientOfflineId: string
): PosCheckoutPayload {
  const parsed = Math.max(0, Number(draft.discountValue) || 0);
  const discount = draft.discountType === 'pct' ? Math.min(parsed, 100) : Math.round(parsed * 100) / 100;

  return {
    customerId: draft.customerId || undefined,
    saleDate,
    paymentMode: draft.paymentMode,
    bankAccountCode: draft.bankAccountCode || undefined,
    tenderedMajor: draft.tendered.trim() || undefined,
    discountType: discount > 0 ? draft.discountType : undefined,
    discountValue: discount > 0 ? discount : undefined,
    clientOfflineId,
    lines: cart.map((c) => ({ productId: c.productId, qty: c.qty, taxRatePct: draft.taxRatePct })),
  };
}
