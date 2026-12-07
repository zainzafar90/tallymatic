import { requestJson } from '../../app/http-client';
import type {
  ClaimResolutionKind,
  ClaimSurplusMode,
  KhataOverviewResponse,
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
  paymentDate: string;
  amountMajor: string | number;
  whtMajor?: string | number;
  paymentMode: string;
  bankAccountCode?: string;
  allocationMode: TrancheMode;
  manualSplits?: Array<{ businessUnitId: string; amountMajor: string | number }>;
  notes?: string;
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

export function fetchKhataOverview(): Promise<KhataOverviewResponse> {
  return requestJson<KhataOverviewResponse>('/api/khata/overview');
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
