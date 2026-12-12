import { useEffect } from 'react';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';

export function usePriceListPage(prefix: string, pageSize: number) {
  const [search, setSearch] = useUrlParam(prefix + 'Search', '');
  const [rawPage, setPage] = useUrlParam(prefix + 'Page', '0');
  const q = useDebouncedValue(search.trim());
  const page = /^\d+$/.test(rawPage) ? Math.min(Number(rawPage), Math.floor(1_000_000 / pageSize)) : 0;

  function onSearch(value: string) {
    setSearch(value);
    setPage('0');
  }

  return {
    search,
    isSearchPending: search.trim() !== q,
    onSearch,
    filter: { q, limit: String(pageSize), offset: String(pageSize * page) },
    pagination: { page, pageSize, onPageChange: (next: number) => setPage(String(next)) },
  };
}

export type PriceListPage = ReturnType<typeof usePriceListPage>;

export function usePriceListPageBounds(
  { pagination: { page, pageSize, onPageChange } }: PriceListPage,
  query: { data?: { total: number }; isPlaceholderData: boolean }
) {
  const total = query.isPlaceholderData ? undefined : query.data?.total;

  useEffect(() => {
    if (total !== undefined && page > 0 && page * pageSize >= total) {
      onPageChange(Math.max(0, Math.ceil(total / pageSize) - 1));
    }
  }, [page, pageSize, total, onPageChange]);
}
