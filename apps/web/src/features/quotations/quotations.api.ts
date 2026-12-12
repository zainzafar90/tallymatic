import type { ListRanges } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';

export type QuotationStatus = 'pending_approval' | 'awaiting_acceptance' | 'accepted' | 'review_rejected' | 'customer_declined' | 'in_progress' | 'ordered' | 'invoiced' | 'rejected' | 'cancelled';

export interface QuotationListRow {
  id: string;
  docNumber: string;
  reference: string;
  customerId: string;
  customerName: string;
  customerAccountNo: string;
  docDate: string;
  dueDate: string;
  total: number;
  totalQty: number;
  lineCount: number;
  status: QuotationStatus;
  version: number;
  notes: string;
  convertedInvoiceId: string | null;
  convertedInvoiceNumber: string | null;
}

export interface QuotationsListResponse {
  totalQuotations: number;
  quotations: QuotationListRow[];
}

export interface QuotationDetailResponse {
  org: { name: string; currency: string; fiscalMode: string };
  quotation: {
    id: string;
    docType: 'SQ' | 'SO';
    docNumber: string;
    reference: string;
    docDate: string;
    dueDate: string;
    status: QuotationStatus;
    version: number;
    notes: string;
    salespersonId: string;
    total: number;
    totalQty: number;
    updatedAt: string;
    convertedInvoiceId: string | null;
    convertedInvoiceNumber: string | null;
  };
  customer: {
    id: string;
    accountNumber: string;
    name: string;
    phone: string;
    address: string;
    creditLimit: number;
    openBalance: number;
    liveKhataToken: string;
  };
  lines: Array<{
    id: string;
    lineNo: number;
    productId: string;
    productCode: string;
    productName: string;
    businessUnitId: string;
    unitName: string;
    qty: number;
    unitPrice: number;
    discountPct: number;
    taxRatePct: number;
    lineTotal: number;
  }>;
}

export interface QuotationsFilterParams extends ListRanges {
  limit?: number;
  offset?: number;
  q?: string;
  customerId?: string;
  customerIds?: string[];
  status?: 'all' | 'pending_approval' | 'awaiting_acceptance' | 'accepted' | 'review_rejected' | 'customer_declined' | 'in_progress' | 'ordered' | 'invoiced' | 'rejected';
  dateFrom?: string;
  dateTo?: string;
  mobile?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export function fetchQuotations(params?: QuotationsFilterParams, signal?: AbortSignal): Promise<QuotationsListResponse> {
  const qs = new URLSearchParams();
  const entries: Array<[string, string | undefined]> = [
    ['limit', params?.limit !== undefined ? String(params.limit) : undefined],
    ['offset', params?.offset ? String(params.offset) : undefined],
    ['q', params?.q?.trim() || undefined],
    ['customerId', params?.customerId || undefined],
    ['customerIds', params?.customerIds && params.customerIds.length > 0 ? params.customerIds.join(',') : undefined],
    ['status', params?.status && params.status !== 'all' ? params.status : undefined],
    ['dateFrom', params?.dateFrom || undefined],
    ['dateTo', params?.dateTo || undefined],
    ['mobile', params?.mobile],
    ['docNo', params?.docNo],
    ['numberFrom', params?.numberFrom],
    ['numberTo', params?.numberTo],
    ['minAmount', params?.minAmount],
    ['maxAmount', params?.maxAmount],
    ['sortBy', params?.sortBy],
    ['sortDir', params?.sortDir],
  ];

  for (const [key, val] of entries) {
    if (val) {
      qs.set(key, val);
    }
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<QuotationsListResponse>(`/api/sales/quotes${suffix}`, { signal });
}

export function fetchQuotationDetail(id: string, signal?: AbortSignal): Promise<QuotationDetailResponse> {
  return requestJson<QuotationDetailResponse>(`/api/sales/quotes/${encodeURIComponent(id)}`, { signal });
}

export function createPipelineDocument(payload: {
  requestApproval?: boolean;
  idempotencyKey?: string;
  docType: 'SQ' | 'SO';
  customerId: string;
  salespersonId?: string;
  docDate: string;
  dueDate?: string;
  reference?: string;
  notes?: string;
  lines: Array<{
    productId: string;
    businessUnitId?: string;
    qty: number;
    unitPriceMajor?: number;
    itemDiscountPct: number;
    taxPct: number;
  }>;
}) {
  const { idempotencyKey, ...body } = payload;

  return requestJson<{ ok: boolean; document: { id: string; docType: string; docNumber: string; version: number } }>(
    '/api/sales/pipeline',
    {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify(body),
    }
  );
}

export function updateQuotation(
  quoteId: string,
  payload: {
    expectedVersion: number;
    customerId: string;
    salespersonId?: string | null;
    docDate: string;
    dueDate?: string | null;
    reference?: string | null;
    notes?: string | null;
    lines: Array<{
      productId: string;
      businessUnitId?: string;
      qty: number;
      unitPriceMajor?: number;
      discountPct: number;
      taxRatePct: number;
    }>;
  }
) {
  return requestJson<{ ok: boolean; quotation: { id: string; docNumber: string; status: QuotationStatus; version: number } }>(
    `/api/sales/quotes/${encodeURIComponent(quoteId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function approveQuotationToInvoice(
  quoteId: string,
  payload: {
    expectedVersion?: number;
    invoiceDate?: string;
    dueDate?: string;
    overrideCreditLimit?: boolean;
    inlineReceipt?: { amountMajor: string | number; paymentMode?: string; bankAccountCode?: string };
    idempotencyKey?: string;
  }
) {
  const { idempotencyKey, ...body } = payload;

  return requestJson<{
    ok: boolean;
    quote: { id: string; docNumber: string; status: QuotationStatus; version: number };
    invoice: { id: string; invoiceNumber: string; total: number; balanceDue: number; status: string };
  }>(`/api/sales/quotes/${encodeURIComponent(quoteId)}/approve`, {
    method: 'POST',
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    body: JSON.stringify(body),
  });
}

export function runQuotationStatusAction(quoteId: string, action: 'reject' | 'reopen' | 'convert') {
  return requestJson<{ ok: boolean }>(`/api/sales/quotes/${encodeURIComponent(quoteId)}/${action}`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
