import type {
  CreateBusinessUnitInput,
  CreateCustomerInput,
  CreateProductInput,
  CreateSupplierInput,
} from '@tallymatic/shared';
import { requestJson } from '../../app/http-client';
import type { MastersOverviewDto } from './masters.types';

export function fetchMastersOverview(): Promise<MastersOverviewDto> {
  return requestJson<MastersOverviewDto>('/api/masters');
}

export function createCustomerMaster(payload: CreateCustomerInput) {
  return requestJson<{ ok: boolean }>('/api/masters/customers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function createSupplierMaster(payload: CreateSupplierInput) {
  return requestJson<{ ok: boolean }>('/api/masters/suppliers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function createProductMaster(payload: CreateProductInput) {
  return requestJson<{ ok: boolean }>('/api/masters/products', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function createBusinessUnitMaster(payload: CreateBusinessUnitInput) {
  return requestJson<{ ok: boolean }>('/api/masters/business-units', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function toggleMasterStatus(
  entity: 'customers' | 'suppliers' | 'products' | 'business-units',
  id: string,
  status: 'active' | 'inactive'
) {
  return requestJson<{ ok: boolean }>(`/api/masters/${entity}/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}
