import { useQuery } from '@tanstack/react-query';
import { requestJson } from '../../app/http-client';

export interface SearchProductHit {
  id: string;
  code: string;
  sku: string | null;
  name: string;
  productType: string;
  defaultBusinessUnitId: string | null;
  salePrice: number;
  purchaseCost: number;
  lowStockThreshold: number;
  stockOnHand: number;
  lots: Array<{ id: string; lotCode: string; qtyRemaining: number; supplierWarrantyUntil: string | null }>;
  status: string;
}

export interface SearchPartyHit {
  id: string;
  accountNumber: string;
  businessName: string;
  phone: string;
  termDays: number;
  creditLimit?: number;
  defaultDiscountPct?: number;
  status: string;
}

export interface MastersSearchResponse<T> {
  type: 'products' | 'customers' | 'suppliers';
  query: string;
  total: number;
  limit: number;
  offset: number;
  items: T[];
}

export function fetchMastersSearch<T>(
  type: 'products' | 'customers' | 'suppliers',
  q: string,
  limit = 40,
  offset = 0
): Promise<MastersSearchResponse<T>> {
  const qs = new URLSearchParams({ type, q, limit: String(limit), offset: String(offset) });

  return requestJson<MastersSearchResponse<T>>(`/api/masters/search?${qs.toString()}`);
}

export function useMastersSearch<T = SearchProductHit>(
  type: 'products' | 'customers' | 'suppliers',
  q: string,
  enabled = true,
  limit = 40
) {
  return useQuery({
    queryKey: ['masters-search', type, q.trim(), limit],
    queryFn: () => fetchMastersSearch<T>(type, q.trim(), limit),
    enabled,
    staleTime: 20_000,
    placeholderData: (prev) => prev,
  });
}
