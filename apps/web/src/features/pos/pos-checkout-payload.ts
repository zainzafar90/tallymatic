import { minorToNumber, type PosQuote } from '@tezaccount/shared';
import { ApiHttpError } from '../../app/http-client';
import { toPriceListOverride } from '../sales/sales-preview.api';
import type { PosCheckoutPayload } from './pos.api';
import type { PosCartLine } from './pos-cart-panel';
import type { PosCheckoutDraft, SubmittedPosSale } from './pos-cart-storage';
import { parseFlatDiscountMinor } from './pos-cart-totals';

const VALID_TENDER_RE = /^\d+(\.\d{1,4})?$/;
const ZERO_TENDER_RE = /^0+(\.0+)?$/;

export function isInvalidPosTender(value: string): boolean {
  const trimmed = value.trim();

  return trimmed.length > 0 && !VALID_TENDER_RE.test(trimmed);
}

export function parsePosTendered(value: string): number {
  const trimmed = value.trim();

  if (!trimmed || !VALID_TENDER_RE.test(trimmed)) {
    return 0;
  }

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function isDefinitivePosClientError(error: unknown): boolean {
  if (!(error instanceof ApiHttpError)) {
    return false;
  }

  return error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 409 && error.status !== 429;
}

export function buildPosCheckoutPayload(
  draft: PosCheckoutDraft,
  cart: PosCartLine[],
  saleDate: string,
  clientOfflineId: string,
  overrideCreditLimit = false,
  acceptedQuote?: PosQuote,
  capturedOffline = false
): PosCheckoutPayload {
  const parsed = Math.max(0, Number(draft.discountValue) || 0);
  const discount = draft.discountType === 'pct' ? Math.min(parsed, 100) : minorToNumber(parseFlatDiscountMinor(draft.discountValue));
  const isCredit = draft.saleType === 'credit';
  const trimmedTender = draft.tendered.trim();
  const isExplicitZero = trimmedTender.length === 0 || ZERO_TENDER_RE.test(trimmedTender);
  let tenderedMajor: string | undefined = trimmedTender || undefined;
  let bankAccountCode: string | undefined = draft.bankAccountCode || undefined;

  if (isCredit) {
    /* Pass malformed non-empty strings through so server rejects instead of silently dropping to 0 */
    tenderedMajor = isExplicitZero ? undefined : trimmedTender;
    bankAccountCode = isExplicitZero ? undefined : (draft.bankAccountCode || undefined);
  }

  const trimmedNotes = draft.notes?.trim() || undefined;
  const priceListOverride = toPriceListOverride(draft.priceListId ?? '');

  return {
    customerId: draft.customerId || undefined,
    ...(priceListOverride !== undefined ? { priceListId: priceListOverride } : {}),
    saleDate,
    ...(isCredit ? { saleType: 'credit' as const } : {}),
    ...(isCredit && overrideCreditLimit ? { overrideCreditLimit: true } : {}),
    paymentMode: draft.paymentMode,
    bankAccountCode,
    tenderedMajor,
    discountType: discount > 0 ? draft.discountType : undefined,
    discountValue: discount > 0 ? discount : undefined,
    ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    clientOfflineId,
    ...(acceptedQuote ? { acceptedQuote } : {}),
    ...(capturedOffline && !isCredit ? { capturedOffline: true as const } : {}),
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
