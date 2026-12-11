import { requestJson } from '../../app/http-client';

export interface PosCheckoutPayload {
  customerId?: string;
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
  rates: Record<string, number>;
}

export function fetchPosCustomerPrices(
  customerId: string,
  productIds: string[],
  signal?: AbortSignal
): Promise<PosCustomerPricesResponse> {
  const qs = productIds.length > 0 ? `?productIds=${encodeURIComponent(productIds.join(','))}` : '';

  return requestJson<PosCustomerPricesResponse>(`/api/pos/customer-prices/${encodeURIComponent(customerId)}${qs}`, {
    signal,
  });
}

export function postPosCheckout(
  payload: PosCheckoutPayload,
  branchId?: string | null
): Promise<{ ok: boolean; replayed: boolean; receipt: PosReceiptDto }> {
  return requestJson<{ ok: boolean; replayed: boolean; receipt: PosReceiptDto }>('/api/pos/checkout', {
    method: 'POST',
    branchId,
    headers: { 'Idempotency-Key': payload.clientOfflineId },
    body: JSON.stringify(payload),
  });
}
