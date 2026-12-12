import { requestJson } from '../../app/http-client';
import type { ShelfWarrantyResponse } from './shelf-warranty.types';

export type RmaOutcome = 'supplier_replacement' | 'supplier_credit' | 'written_off';

export interface SettleRmaPayload {
  claimId: string;
  settledDate: string;
  outcome: RmaOutcome;
  replacementSerial?: string;
  supplierId?: string;
  notes?: string;
}

export interface SettleQuarantineLotPayload {
  lotId: string;
  settledDate: string;
  outcome: RmaOutcome;
  replacementSerial?: string;
  supplierId?: string;
  qty?: number;
  notes?: string;
}

export interface ClaimsPageParams {
  limit: number;
  offset: number;
  q?: string;
}

export function fetchShelfWarranty(params: ClaimsPageParams, signal?: AbortSignal): Promise<ShelfWarrantyResponse> {
  const qs = new URLSearchParams({ limit: String(params.limit), offset: String(params.offset) });

  if (params.q) {
    qs.set('q', params.q);
  }

  return requestJson<ShelfWarrantyResponse>(`/api/inventory/shelf-warranty?${qs.toString()}`, { signal });
}

export function postSettleSupplierRma(
  payload: SettleRmaPayload
): Promise<{ ok: boolean; claimNumber: string; supplierRmaStatus: string }> {
  return requestJson('/api/claims/settle-rma', {
    method: 'POST',
    headers: { 'Idempotency-Key': `rma-${payload.claimId}-${payload.outcome}` },
    body: JSON.stringify(payload),
  });
}

export function postSettleQuarantineLot(
  payload: SettleQuarantineLotPayload
): Promise<{ ok: boolean; lotId: string; lotCode: string; voucherNo: string; outcome: RmaOutcome }> {
  return requestJson('/api/claims/settle-quarantine-lot', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
