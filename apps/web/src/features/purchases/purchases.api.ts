import type { CreateSupplierBillInput, RecordSupplierPaymentInput } from '@tallymatic/shared';
import { requestJson } from '../../app/http-client';
import type { PurchasesOverviewDto } from './purchases.types';

export function fetchPurchasesOverview(): Promise<PurchasesOverviewDto> {
  return requestJson<PurchasesOverviewDto>('/api/purchases/overview');
}

export function postSupplierBill(payload: CreateSupplierBillInput) {
  return requestJson<{ ok: boolean; bill: { billNumber: string } }>('/api/purchases/bills', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function postSupplierPayment(payload: RecordSupplierPaymentInput) {
  return requestJson<{ ok: boolean; payment: { voucherNo: string } }>('/api/purchases/payments', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}
