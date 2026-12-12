import { toMinor, type PosQuote } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';

export interface PosCheckoutPayload {
  acceptedQuote?: PosQuote;
  capturedOffline?: true;
  customerId?: string;
  priceListId?: string | null;
  saleDate: string;
  saleType?: 'paid' | 'credit';
  overrideCreditLimit?: boolean;
  paymentMode: string;
  bankAccountCode?: string;
  tenderedMajor?: string;
  discountType?: 'pct' | 'amount';
  discountValue?: number;
  notes?: string;
  clientOfflineId: string;
  lines: Array<{
    productId: string;
    qty: number;
    unitPriceMajor?: string;
    taxRatePct: number;
  }>;
}

export interface PosReceiptDto {
  invoiceId: string;
  invoiceNumber: string;
  branchId?: string;
  receiptVoucherNo: string | null;
  saleDate: string;
  dueDate?: string;
  customerName: string;
  saleType?: 'paid' | 'credit';
  paymentMode: string;
  notes?: string;
  clientOfflineId: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paid?: number;
  balanceDue?: number;
  tendered: number;
  change: number;
  items: Array<{
    productName: string;
    qty: number;
    lineTotal: number;
    claimExpiresAt: string | null;
  }>;
}

export interface PosCustomerPricesResponse {
  priceListId: string | null;
  priceListName: string | null;
  prices: Record<string, { name?: string; unitPriceMinor: string; defaultDiscountBps: number }>;
}

async function fetchRatePage(
  customerId: string,
  productIds: string[],
  priceListOverride?: string | null,
  signal?: AbortSignal
): Promise<PosCustomerPricesResponse> {
  const qs = new URLSearchParams();

  if (productIds.length > 0) {
    qs.set('productIds', productIds.join(','));
  }

  if (priceListOverride === null) {
    qs.set('priceListId', 'none');
  } else if (typeof priceListOverride === 'string') {
    qs.set('priceListId', priceListOverride);
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<PosCustomerPricesResponse>(`/api/pos/customer-prices/${encodeURIComponent(customerId || 'walk-in')}${suffix}`, {
    signal,
  });
}

export async function fetchPosCustomerPrices(
  customerId: string,
  productIds: string[],
  priceListOverride?: string | null,
  signal?: AbortSignal
): Promise<PosCustomerPricesResponse> {
  const pages: PosCustomerPricesResponse[] = [];

  for (let start = 0; start < productIds.length; start += 50) {
    pages.push(await fetchRatePage(customerId, productIds.slice(start, start + 50), priceListOverride, signal));
  }

  const first = pages[0];
  const prices = Object.assign({}, ...pages.map((page) => page.prices)) as PosCustomerPricesResponse['prices'];

  if (!first || pages.some((page) => page.priceListId !== first.priceListId) || productIds.some((id) => !prices[id])) {
    throw new Error('Could not resolve consistent prices for every item');
  }

  return { ...first, prices };
}

export function postPosCheckout(
  payload: PosCheckoutPayload,
  branchId?: string | null,
  summaryTotal?: number
): Promise<{ ok: boolean; replayed: boolean; receipt: PosReceiptDto }> {
  return requestJson<{ ok: boolean; replayed: boolean; receipt: PosReceiptDto }>('/api/pos/checkout', {
    method: 'POST',
    branchId,
    headers: {
      'Idempotency-Key': payload.clientOfflineId,
      /* Preserve the original hash on legacy retries */
      ...(!payload.acceptedQuote && summaryTotal !== undefined ? { 'X-Pos-Expected-Total-Minor': toMinor(summaryTotal).toString() } : {}),
    },
    body: JSON.stringify(payload),
  });
}
