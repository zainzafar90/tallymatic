import type { ListRanges } from '@tezaccount/shared';

export interface SalesListParams extends ListRanges {
  q?: string;
  limit?: number;
  offset?: number;
  customerId?: string;
  customerIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  documentStatus?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export function salesListQuery(params?: SalesListParams) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === false || (key === 'offset' && !value)) {
      continue;
    }

    if ((key === 'statusFilter' || key === 'paymentMode' || key === 'documentStatus') && value === 'all') {
      continue;
    }

    const text = value === true ? '1' : String(value).trim();

    if (text) {
      query.set(key, text);
    }
  }

  if (params?.sortBy) {
    query.set('sortDir', params.sortDir ?? 'desc');
  }

  return query.size ? '?' + query.toString() : '';
}
