import type { CreatePdcInput } from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import type {
  ClaimResolutionKind,
  ClaimSurplusMode,
  KhataOverviewResponse,
  PartyTimelineResponse,
  TrancheMode,
} from './khata.types';

export interface CreateCombinedInvoicePayload {
  customerId: string;
  branchId?: string;
  invoiceDate: string;
  overrideCreditLimit?: boolean;
  idempotencyKey?: string;
  lines: Array<{
    productId: string;
    lotId?: string;
    qty: number;
    unitPriceMajor?: string | number;
    taxRatePct: number;
  }>;
}

export interface RecordTranchePayload {
  customerId: string;
  invoiceId?: string;
  invoiceAllocations?: Array<{ invoiceId: string; amountMajor: string | number }>;
  paymentDate: string;
  amountMajor: string | number;
  whtMajor?: string | number;
  paymentMode: string;
  bankAccountCode?: string;
  allocationMode: TrancheMode;
  manualSplits?: Array<{ businessUnitId: string; amountMajor: string | number }>;
  reference?: string;
  notes?: string;
  holdAsAdvance?: boolean;
  idempotencyKey?: string;
}

export interface LogClaimPayload {
  customerId: string;
  invoiceId: string;
  invoiceLineId: string;
  claimDate: string;
  qty: number;
  resolution: ClaimResolutionKind;
  approvedAmountMajor?: string | number;
  surplusMode: ClaimSurplusMode;
  managerOverrideExpired: boolean;
  reason: string;
  idempotencyKey?: string;
}

function buildIdempotencyHeaders(key: string | undefined): Record<string, string> {
  if (!key) {
    return {};
  }

  return { 'Idempotency-Key': key };
}

export interface KhataOverviewParams {
  limit?: number;
  offset?: number;
  q?: string;
  slim?: boolean;
  customerId?: string;
  showZero?: boolean;
}

export function fetchKhataOverview(params?: KhataOverviewParams, signal?: AbortSignal): Promise<KhataOverviewResponse> {
  if (!params) {
    return requestJson<KhataOverviewResponse>('/api/khata/overview', { signal });
  }

  const qs = new URLSearchParams();

  if (params.limit !== undefined) {
    qs.set('limit', String(params.limit));
  }

  if (params.offset !== undefined && params.offset > 0) {
    qs.set('offset', String(params.offset));
  }

  if (params.q && params.q.trim()) {
    qs.set('q', params.q.trim());
  }

  if (params.slim) {
    qs.set('slim', '1');
  }

  if (params.customerId) {
    qs.set('customerId', params.customerId);
  }

  if (params.showZero) {
    qs.set('showZero', '1');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<KhataOverviewResponse>(`/api/khata/overview${suffix}`, { signal });
}

export function fetchPartyTimeline(customerId: string, signal?: AbortSignal): Promise<PartyTimelineResponse> {
  return requestJson<PartyTimelineResponse>(`/api/khata/customers/${encodeURIComponent(customerId)}/timeline`, { signal });
}

export function postCombinedInvoice(
  payload: CreateCombinedInvoicePayload
): Promise<{ ok: boolean; invoiceNumber: string; invoiceId: string }> {
  const { idempotencyKey, ...body } = payload;

  return requestJson('/api/sales/invoices', {
    method: 'POST',
    headers: buildIdempotencyHeaders(idempotencyKey),
    body: JSON.stringify(body),
  });
}

export function postTranchePayment(
  payload: RecordTranchePayload
): Promise<{ ok: boolean; voucherNo: string; receiptId: string }> {
  const { idempotencyKey, ...body } = payload;

  return requestJson('/api/sales/tranches', {
    method: 'POST',
    headers: buildIdempotencyHeaders(idempotencyKey),
    body: JSON.stringify(body),
  });
}

export function postReceivePdc(
  payload: CreatePdcInput,
  idempotencyKey: string
): Promise<{ ok: boolean; pdc: { chequeNumber: string } }> {
  return requestJson('/api/banking/pdcs', {
    method: 'POST',
    headers: buildIdempotencyHeaders(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export function postAllocateReceiptAdvance(
  receiptId: string,
  payload: {
    allocationDate: string;
    allocationMode: 'pro_rata' | 'priority_waterfall';
    invoiceAllocations?: Array<{ invoiceId: string; amountMajor: string | number }>;
    idempotencyKey?: string;
  }
): Promise<{ ok: boolean; allocation: { appliedAmount: number; remainingAdvance: number } }> {
  const { idempotencyKey, ...body } = payload;

  return requestJson(`/api/sales/receipts/${encodeURIComponent(receiptId)}/allocate`, {
    method: 'POST',
    headers: buildIdempotencyHeaders(idempotencyKey),
    body: JSON.stringify(body),
  });
}

export function postOffsetSalesCredit(
  creditId: string,
  payload: { offsetDate: string; targetInvoiceId: string; amountMajor?: string | number; idempotencyKey?: string }
): Promise<{ ok: boolean; offset: { appliedAmount: number; invoiceBalanceDue: number; remainingCredit: number } }> {
  const { idempotencyKey, ...body } = payload;

  return requestJson(`/api/sales/credits/${encodeURIComponent(creditId)}/offset`, {
    method: 'POST',
    headers: buildIdempotencyHeaders(idempotencyKey),
    body: JSON.stringify(body),
  });
}

export function postWarrantyClaim(
  payload: LogClaimPayload
): Promise<{ ok: boolean; claimNumber: string; eligibilityStatus: string }> {
  const { idempotencyKey, ...body } = payload;

  return requestJson('/api/claims', {
    method: 'POST',
    headers: buildIdempotencyHeaders(idempotencyKey),
    body: JSON.stringify(body),
  });
}
