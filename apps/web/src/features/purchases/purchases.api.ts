import type { CreateSupplierBillInput, RecordSupplierPaymentInput } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchasesOverviewParams {
  limit?: number;
  offset?: number;
  slim?: boolean;
}

export function fetchPurchasesOverview(params?: PurchasesOverviewParams, signal?: AbortSignal): Promise<PurchasesOverviewDto> {
  const qs = new URLSearchParams();

  if (params?.limit !== undefined) {
    qs.set('limit', String(params.limit));
  }

  if (params?.offset) {
    qs.set('offset', String(params.offset));
  }

  if (params?.slim) {
    qs.set('slim', '1');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<PurchasesOverviewDto>(`/api/purchases/overview${suffix}`, { signal });
}

export function postSupplierBill(payload: CreateSupplierBillInput & { idempotencyKey?: string }) {
  const { idempotencyKey, ...body } = payload;

  return requestJson<{ ok: boolean; bill: { id: string; billNumber: string; totalMinor: string } }>('/api/purchases/bills', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey ?? crypto.randomUUID() },
    body: JSON.stringify(body),
  });
}

export function postSupplierPayment(payload: RecordSupplierPaymentInput) {
  return requestJson<{ ok: boolean; payment: { voucherNo: string } }>('/api/purchases/payments', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}
