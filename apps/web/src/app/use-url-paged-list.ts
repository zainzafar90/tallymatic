import { useCallback } from 'react';
import { useDebouncedValue } from './use-debounced-value';
import { usePageParam } from './use-page-param';
import { useUrlParam } from './url-state';

export interface UrlPagedList {
  search: string;
  setSearch: (next: string) => void;
  page: number;
  setPage: (next: number) => void;
  pageSize: number;
  params: { limit: number; offset: number; q?: string };
}

export function useUrlPagedList(key: string, pageSize: number): UrlPagedList {
  const [search, setSearchRaw] = useUrlParam(`${key}q`, '');
  const [page, setPage] = usePageParam(`${key}page`);
  const debounced = useDebouncedValue(search, 220);
  const setSearch = useCallback(
    (next: string) => {
      setSearchRaw(next);
      setPage(0);
    },
    [setSearchRaw, setPage]
  );

  return {
    search,
    setSearch,
    page,
    setPage,
    pageSize,
    params: { limit: pageSize, offset: page * pageSize, q: debounced.trim() || undefined },
  };
}
