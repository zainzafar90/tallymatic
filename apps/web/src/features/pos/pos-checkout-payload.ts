import { minorToNumber } from '@tallymatic/shared';
import type { PosCheckoutPayload } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';
import type { PosCheckoutDraft, SubmittedPosSale } from './pos-cart-storage';
import { parseFlatDiscountMinor } from './pos-cart-totals';

export function buildPosCheckoutPayload(
  draft: PosCheckoutDraft,
  cart: PosCartLine[],
  saleDate: string,
  clientOfflineId: string
): PosCheckoutPayload {
  const parsed = Math.max(0, Number(draft.discountValue) || 0);
  const discount = draft.discountType === 'pct' ? Math.min(parsed, 100) : minorToNumber(parseFlatDiscountMinor(draft.discountValue));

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

export function freezeSubmittedSale(
  existing: SubmittedPosSale | null,
  build: () => Omit<SubmittedPosSale, 'branchId'>,
  activeBranchId: string | null
): SubmittedPosSale {
  return existing ?? { ...build(), branchId: activeBranchId };
}
