import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import type { PurchasesSupplierDto } from '../purchases/purchases.types';

export interface DirectoryParams {
  q?: string;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  status?: 'active' | 'inactive' | 'all';
  minBalance?: string;
  maxBalance?: string;
}

export interface DirectoryContact {
  status: string;
  phone: string | null;
  mobile: string | null;
  contactName: string | null;
  email: string | null;
}

export interface SupplierDirectory {
  totalSuppliers: number;
  totalPayables: number;
  showBalance: boolean;
  suppliers: Array<PurchasesSupplierDto & DirectoryContact>;
}

export function partyDirectoryQuery(params?: DirectoryParams) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== '') {
      query.set(key, String(value));
    }
  }

  return query.size ? '?' + query.toString() : '';
}

export function useSupplierDirectory(params: DirectoryParams) {
  return useQuery({
    queryKey: [...queryKeys.purchases, 'suppliers', params],
    queryFn: ({ signal }) => requestJson<SupplierDirectory>('/api/purchases/suppliers' + partyDirectoryQuery(params), { signal }),
    placeholderData: keepPreviousData,
  });
}
