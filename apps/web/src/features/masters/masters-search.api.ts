import { useQuery } from '@tanstack/react-query';
import { requestJson } from '../../app/http-client';

export interface SearchProductHit {
  id: string;
  code: string;
  sku: string | null;
  name: string;
  productType: string;
  categoryId?: string | null;
  defaultBusinessUnitId: string | null;
  salePrice: number;
  salePriceMinor?: string;
  itemDiscountBps?: number;
  purchaseCost: number;
  lowStockThreshold: number;
  stockOnHand: number;
  lots: Array<{ id: string; lotCode: string; serialNumber?: string | null; qtyRemaining: number; supplierWarrantyUntil: string | null }>;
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

export interface MastersSearchExtraOpts {
  inStock?: boolean;
  ids?: string[];
  categoryIds?: string[];
}

export function fetchMastersSearch<T>(
  type: 'products' | 'customers' | 'suppliers',
  q: string,
  limit = 40,
  offset = 0,
  opts?: MastersSearchExtraOpts,
  signal?: AbortSignal
): Promise<MastersSearchResponse<T>> {
  const qs = new URLSearchParams({ type, q, limit: String(limit), offset: String(offset) });

  if (opts?.inStock) {
    qs.set('inStock', '1');
  }

  if (opts?.ids && opts.ids.length > 0) {
    qs.set('ids', opts.ids.join(','));
  }

  if (opts?.categoryIds && opts.categoryIds.length > 0) {
    qs.set('categoryId', opts.categoryIds.join(','));
  }

  return requestJson<MastersSearchResponse<T>>(`/api/masters/search?${qs.toString()}`, { signal });
}

export function useMastersSearch<T = SearchProductHit>(
  type: 'products' | 'customers' | 'suppliers',
  q: string,
  enabled = true,
  limit = 40,
  opts?: MastersSearchExtraOpts,
  offset = 0
) {
  const idsKey = opts?.ids?.join(',') ?? '';

  return useQuery({
    queryKey: ['masters-search', type, q.trim(), limit, offset, opts?.inStock ? 1 : 0, idsKey, opts?.categoryIds?.join(',') ?? ''],
    queryFn: ({ signal }) => fetchMastersSearch<T>(type, q.trim(), limit, offset, opts, signal),
    enabled,
    staleTime: 20_000,
    placeholderData: (prev) => prev,
  });
}
