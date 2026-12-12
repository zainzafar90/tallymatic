import type { DocumentDraftRef, CreateSupplierBillInput, ListRanges, RecordSupplierPaymentInput } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchasesOverviewParams extends ListRanges {
  registerOnly?: boolean;
  filter?: string;
  bankAccountId?: string;
  limit?: number;
  offset?: number;
  slim?: boolean;
  tab?: 'bills' | 'orders' | 'payments';
  q?: string;
  supplierId?: string;
  statusFilter?: 'all' | 'open' | 'paid';
  paymentMode?: string;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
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

  if (params?.registerOnly) {
    qs.set('registerOnly', '1');
  }

  for (const key of ['bankAccountId', 'docNo', 'numberFrom', 'numberTo', 'minAmount', 'maxAmount', 'minBalance', 'maxBalance'] as const) {
    const value = params?.[key];

    if (value) {
      qs.set(key, value);
    }
  }

  if (params?.filter) {
    qs.set(params.tab === 'bills' ? 'billType' : 'purchaseStatus', params.filter);
  }

  if (params?.tab) {
    qs.set('tab', params.tab);
  }

  if (params?.q?.trim()) {
    qs.set('q', params.q.trim());
  }

  if (params?.supplierId) {
    qs.set('supplierId', params.supplierId);
  }

  if (params?.statusFilter && params.statusFilter !== 'all') {
    qs.set('statusFilter', params.statusFilter);
  }

  if (params?.paymentMode && params.paymentMode !== 'all') {
    qs.set('paymentMode', params.paymentMode);
  }

  if (params?.dateFrom) {
    qs.set('dateFrom', params.dateFrom);
  }

  if (params?.dateTo) {
    qs.set('dateTo', params.dateTo);
  }

  if (params?.sortBy) {
    qs.set('sortBy', params.sortBy);
    qs.set('sortDir', params.sortDir ?? 'desc');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<PurchasesOverviewDto>(`/api/purchases/overview${suffix}`, { signal });
}

export function postSupplierBill(payload: CreateSupplierBillInput & { idempotencyKey?: string; draft?: DocumentDraftRef }) {
  const { idempotencyKey, ...body } = payload;

  return requestJson<{ ok: boolean; bill: { id: string; billNumber: string; totalMinor: string } }>('/api/purchases/bills', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey ?? crypto.randomUUID() },
    body: JSON.stringify(body),
  });
}

export function postSupplierPayment(payload: RecordSupplierPaymentInput & { draft?: DocumentDraftRef }) {
  return requestJson<{ ok: boolean; payment: { voucherNo: string } }>('/api/purchases/payments', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}
