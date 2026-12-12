import type {
  CreateBusinessUnitInput,
  CreateCategoryInput,
  CreateCustomerInput,
  CreateProductInput,
  CreateSupplierInput,
  SplitFlatCategoriesInput,
  UpdateBusinessUnitInput,
  UpdateCategoryInput,
  UpdateCustomerInput,
  UpdateProductInput,
  UpdateSupplierInput,
} from '@tezaccount/shared';
import { requestJson } from '../../app/http-client';
import type { CustomerMasterDto, MastersOverviewDto, ProductMasterDto, SupplierMasterDto } from './masters.types';

export interface MastersOverviewParams {
  limit?: number;
  offset?: number;
  q?: string;
  stockFilter?: string;
  status?: 'active' | 'inactive' | 'all';
  categoryId?: string;
  businessUnitId?: string;
  minAmount?: string;
  maxAmount?: string;
  customerId?: string;
  supplierId?: string;
  slim?: boolean;
  entity?: 'customers' | 'suppliers' | 'products';
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export function fetchMastersOverview(params?: MastersOverviewParams, signal?: AbortSignal): Promise<MastersOverviewDto> {
  const qs = new URLSearchParams();

  if (params?.limit !== undefined) {
    qs.set('limit', String(params.limit));
  }

  if (params?.offset) {
    qs.set('offset', String(params.offset));
  }

  if (params?.q?.trim()) {
    qs.set('q', params.q.trim());
  }

  if (params?.stockFilter && params.stockFilter !== 'all') {
    qs.set('stockFilter', params.stockFilter);
  }

  if (params?.status) {
    qs.set('status', params.status);
  }

  if (params?.categoryId) {
    qs.set('categoryId', params.categoryId);
  }

  if (params?.businessUnitId) {
    qs.set('businessUnitId', params.businessUnitId);
  }

  if (params?.minAmount !== undefined) {
    qs.set('minAmount', params.minAmount);
  }

  if (params?.maxAmount !== undefined) {
    qs.set('maxAmount', params.maxAmount);
  }

  if (params?.entity) {
    qs.set('entity', params.entity);
  }

  if (params?.customerId) {
    qs.set('customerId', params.customerId);
  }

  if (params?.supplierId) {
    qs.set('supplierId', params.supplierId);
  }

  if (params?.slim) {
    qs.set('slim', '1');
  }

  if (params?.sortBy) {
    qs.set('sortBy', params.sortBy);
    qs.set('sortDir', params.sortDir ?? 'asc');
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<MastersOverviewDto>(`/api/masters${suffix}`, { signal });
}

export function fetchCategoryOptions(signal?: AbortSignal) {
  return requestJson<Pick<MastersOverviewDto, 'categories'>>('/api/masters/categories', { signal });
}

export function createCustomerMaster(payload: CreateCustomerInput) {
  return requestJson<{ ok: boolean; customer: CustomerMasterDto }>('/api/masters/customers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateCustomerMaster(id: string, payload: UpdateCustomerInput) {
  return requestJson<{ ok: boolean }>(`/api/masters/customers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createSupplierMaster(payload: CreateSupplierInput) {
  return requestJson<{ ok: boolean; supplier: SupplierMasterDto }>('/api/masters/suppliers', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateSupplierMaster(id: string, payload: UpdateSupplierInput) {
  return requestJson<{ ok: boolean }>(`/api/masters/suppliers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createProductMaster(payload: CreateProductInput) {
  return requestJson<{ ok: boolean; product: ProductMasterDto }>('/api/masters/products', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(payload),
  });
}

export function updateProductMaster(id: string, payload: UpdateProductInput) {
  return requestJson<{ ok: boolean }>(`/api/masters/products/${id}`, {
    method: 'PATCH',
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

export function updateBusinessUnitMaster(id: string, payload: UpdateBusinessUnitInput) {
  return requestJson<{ ok: boolean }>(`/api/masters/business-units/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createCategoryMaster(payload: CreateCategoryInput) {
  return requestJson<{ ok: boolean }>('/api/masters/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCategoryMaster(id: string, payload: UpdateCategoryInput) {
  return requestJson<{ ok: boolean }>(`/api/masters/categories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function splitFlatCategories(payload: SplitFlatCategoriesInput) {
  return requestJson<{ ok: boolean; splitCount: number; createdParents: number }>('/api/masters/categories/split-flat', {
    method: 'POST',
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
