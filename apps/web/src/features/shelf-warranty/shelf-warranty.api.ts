import { requestJson } from '../../app/http-client';
import type { ShelfWarrantyResponse } from './shelf-warranty.types';

export interface SettleRmaPayload {
  claimId: string;
  settledDate: string;
  outcome: 'supplier_replacement' | 'supplier_credit' | 'written_off';
}

export function fetchShelfWarranty(): Promise<ShelfWarrantyResponse> {
  return requestJson<ShelfWarrantyResponse>('/api/inventory/shelf-warranty');
}

export function postSettleSupplierRma(
  payload: SettleRmaPayload
): Promise<{ ok: boolean; claimNumber: string; supplierRmaStatus: string }> {
  return requestJson('/api/claims/settle-rma', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
