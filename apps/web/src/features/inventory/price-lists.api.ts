import { requestJson } from '../../app/http-client';

export interface PriceListItemDto {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  basePrice: number;
  customPrice: number;
  overrideDiscounts: boolean;
}

export interface PriceListDto {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  status: string;
  productCount: number;
  customerCount: number;
  customerIds: string[];
  customers: Array<{ id: string; name: string; accountNumber: string }>;
  items: PriceListItemDto[];
}

export interface PriceListsOverviewResponse {
  priceLists: PriceListDto[];
  products: Array<{ id: string; code: string; name: string; salePrice: number }>;
  customers: Array<{ id: string; accountNumber: string; name: string }>;
}

export function fetchPriceListsOverview(): Promise<PriceListsOverviewResponse> {
  return requestJson<PriceListsOverviewResponse>('/api/inventory/price-lists');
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
): Promise<{ ok: boolean; updated: number }> {
  return requestJson(`/api/inventory/price-lists/${encodeURIComponent(id)}/rates`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  });
}

export function assignPriceListCustomersApi(
  id: string,
  customerIds: string[]
): Promise<{ ok: boolean; assigned: number }> {
  return requestJson(`/api/inventory/price-lists/${encodeURIComponent(id)}/customers`, {
    method: 'PUT',
    body: JSON.stringify({ customerIds }),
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
