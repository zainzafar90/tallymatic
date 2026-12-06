import { requestJson } from '../../app/http-client';
import type {
  ClaimResolutionKind,
  ClaimSurplusMode,
  KhataOverviewResponse,
  TrancheMode,
} from './khata.types';

export interface CreateCombinedInvoicePayload {
  customerId: string;
  branchId: string;
  invoiceDate: string;
  lines: Array<{
    productId: string;
    lotId?: string;
    qty: number;
    unitPriceMajor: number;
    taxRatePct: number;
  }>;
}

export interface RecordTranchePayload {
  customerId: string;
  invoiceId?: string;
  paymentDate: string;
  amountMajor: number;
  whtMajor: number;
  paymentMode: string;
  bankAccountCode: string;
  allocationMode: TrancheMode;
  manualSplits?: Array<{ businessUnitId: string; amountMajor: number }>;
  notes?: string;
}

export interface LogClaimPayload {
  customerId: string;
  invoiceId: string;
  invoiceLineId: string;
  claimDate: string;
  qty: number;
  resolution: ClaimResolutionKind;
  approvedAmountMajor?: number;
  surplusMode: ClaimSurplusMode;
  managerOverrideExpired: boolean;
  reason: string;
}

export function fetchKhataOverview(): Promise<KhataOverviewResponse> {
  return requestJson<KhataOverviewResponse>('/api/khata/overview');
}

export function postCombinedInvoice(
  payload: CreateCombinedInvoicePayload
): Promise<{ ok: boolean; invoiceNumber: string; invoiceId: string }> {
  return requestJson('/api/sales/invoices', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function postTranchePayment(
  payload: RecordTranchePayload
): Promise<{ ok: boolean; voucherNo: string; receiptId: string }> {
  return requestJson('/api/sales/tranches', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function postWarrantyClaim(
  payload: LogClaimPayload
): Promise<{ ok: boolean; claimNumber: string; eligibilityStatus: string }> {
  return requestJson('/api/claims', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
