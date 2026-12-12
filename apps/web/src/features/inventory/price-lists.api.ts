import { requestJson } from '../../app/http-client';

export interface PriceListDto {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  status: string;
  productCount: number;
  customerCount: number;
}

export interface PriceListProduct {
  id: string;
  code: string;
  name: string;
  salePrice: string;
  customPrice: string | null;
  overrideDiscounts: boolean | null;
}

export interface PriceListCustomer {
  id: string;
  accountNumber: string;
  name: string;
  assigned: boolean;
}

export interface PriceListsOverviewResponse {
  priceLists: PriceListDto[];
  selected: PriceListDto | null;
  total: number;
}

const endpoint = '/api/inventory/price-lists';

export function fetchPriceListsOverview(filter: string) {
  return requestJson<PriceListsOverviewResponse>(endpoint + '?' + filter);
}

export function fetchPriceListOptions() {
  return requestJson<{ priceLists: Pick<PriceListDto, 'id' | 'name' | 'isDefault'>[] }>(endpoint + '/options');
}

export function fetchPriceListCustomers(id: string, filter: string) {
  return requestJson<{ customers: PriceListCustomer[]; total: number }>(
    `${endpoint}/${encodeURIComponent(id)}/customers?${filter}`
  );
}

export function fetchPriceListProducts(id: string, filter: string) {
  return requestJson<{ products: PriceListProduct[]; total: number }>(
    `${endpoint}/${encodeURIComponent(id)}/products?${filter}`
  );
}

export function createPriceListApi(payload: {
  name: string;
  description?: string;
  isDefault?: boolean;
}): Promise<{ ok: boolean; priceList: { id: string; name: string } }> {
  return requestJson('/api/inventory/price-lists', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function savePriceListRatesApi(
  id: string,
  items: Array<{ productId: string; customPriceMajor: string | number; overrideDiscounts: boolean }>
): Promise<{ ok: boolean; updatedCount: number }> {
  return requestJson(`/api/inventory/price-lists/${encodeURIComponent(id)}/rates`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  });
}

export function assignPriceListCustomersApi(
  id: string,
  customerId: string,
  assigned: boolean
): Promise<{ ok: boolean; assignedCount: number }> {
  return requestJson(`/api/inventory/price-lists/${encodeURIComponent(id)}/customers`, {
    method: 'PUT',
    body: JSON.stringify({ customerIds: assigned ? [customerId] : [], scopeCustomerIds: [customerId] }),
  });
}

export function updatePriceListApi(
  id: string,
  payload: { name?: string; description?: string | null; isDefault?: boolean; status?: 'active' | 'inactive' }
): Promise<{ ok: boolean; priceList: { id: string; name: string; isDefault: boolean; status: string } }> {
  return requestJson(`/api/inventory/price-lists/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function removePriceListRateApi(
  id: string,
  productId: string
): Promise<{ ok: boolean; id: string; productId: string; removed: boolean }> {
  return requestJson(
    `/api/inventory/price-lists/${encodeURIComponent(id)}/rates/${encodeURIComponent(productId)}`,
    { method: 'DELETE' }
  );
}
