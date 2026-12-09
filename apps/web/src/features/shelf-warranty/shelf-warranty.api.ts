import { requestJson } from '../../app/http-client';
import type { ShelfWarrantyResponse } from './shelf-warranty.types';

export interface SettleRmaPayload {
  claimId: string;
  settledDate: string;
  outcome: 'supplier_replacement' | 'supplier_credit' | 'written_off';
}

export interface ClaimsPageParams {
  limit: number;
  offset: number;
  q?: string;
}

export function fetchShelfWarranty(params: ClaimsPageParams): Promise<ShelfWarrantyResponse> {
  const qs = new URLSearchParams({ limit: String(params.limit), offset: String(params.offset) });

  if (params.q) {
    qs.set('q', params.q);
  }

  return requestJson<ShelfWarrantyResponse>(`/api/inventory/shelf-warranty?${qs.toString()}`);
}

export function postSettleSupplierRma(
  payload: SettleRmaPayload
): Promise<{ ok: boolean; claimNumber: string; supplierRmaStatus: string }> {
  return requestJson('/api/claims/settle-rma', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
