import type { SalesCreditRefundMode } from '@tezaccount/shared';
import { requestJson } from '../../../app/http-client';
import type { ClaimResolutionKind, ClaimSurplusMode } from '../../khata/khata.types';

export interface ReturnableLineDto {
  lineId: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  reference: string;
  invoiceStatus: string;
  invoiceTotal: number;
  invoiceBalanceDue: number;
  lineTotalMinor?: string;
  customerBalanceMinor?: string;
  customerId: string;
  customerName: string;
  customerAccountNumber: string;
  productId: string;
  productCode: string;
  productName: string;
  serialNumber?: string | null;
  businessUnitId: string;
  divisionName: string;
  unitSliceRemaining: number;
  qtySold: number;
  qtyCredited: number;
  qtyClaimed: number;
  returnableQty: number;
  unitNetRate: number;
  claimExpiresAt: string | null;
  warrantyDaysLeft: number | null;
  warrantyStatus: 'in_warranty' | 'expired' | 'none';
}

export interface ReturnableLinesParams {
  customerId?: string;
  productId?: string;
  invoiceId?: string;
  lineId?: string;
  q?: string;
  limit?: number;
}

export function fetchReturnableLines(params?: ReturnableLinesParams): Promise<{ lines: ReturnableLineDto[] }> {
  const qs = new URLSearchParams();
  const entries: Array<[string, string | undefined]> = [
    ['customerId', params?.customerId || undefined],
    ['productId', params?.productId || undefined],
    ['invoiceId', params?.invoiceId || undefined],
    ['lineId', params?.lineId || undefined],
    ['q', params?.q?.trim() || undefined],
    ['limit', params?.limit !== undefined ? String(params.limit) : undefined],
  ];

  for (const [k, v] of entries) {
    if (v) {
      qs.set(k, v);
    }
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<{ lines: ReturnableLineDto[] }>(`/api/sales/returnable-lines${suffix}`);
}

export function postQuickSalesReturn(
  payload: {
    invoiceId: string;
    creditDate: string;
    restockType: 'good_stock' | 'quarantine_claim';
    refundMode?: SalesCreditRefundMode;
    refundBankAccountCode?: string;
    notes?: string;
    lines: Array<{ invoiceLineId: string; productId: string; qty: number }>;
  },
  idempotencyKey: string
): Promise<{ credit: { id: string; creditNumber: string; total: number; refundVoucherNo?: string | null; cashRefunded?: number } }> {
  return requestJson('/api/sales/credits', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export function postQuickWarrantyClaim(
  payload: {
    customerId: string;
    invoiceId: string;
    invoiceLineId: string;
    claimDate: string;
    qty: number;
    resolution: ClaimResolutionKind;
    replacementLotId?: string;
    approvedAmountMajor?: string;
    surplusMode: ClaimSurplusMode;
    managerOverrideExpired: boolean;
    reason: string;
    notes?: string;
  },
  idempotencyKey: string
): Promise<{ ok: boolean; claimId: string; claimNumber: string; eligibilityStatus: string }> {
  return requestJson('/api/claims', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(payload),
  });
}
