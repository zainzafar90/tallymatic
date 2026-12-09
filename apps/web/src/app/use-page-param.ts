import { useCallback } from 'react';
import { useUrlParam } from './url-state';

export function usePageParam(key: string): [number, (next: number) => void] {
  const [raw, setRaw] = useUrlParam(key, '0');
  const parsed = Number.parseInt(raw, 10);
  const page = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  const setPage = useCallback((next: number) => setRaw(String(Math.max(next, 0))), [setRaw]);

  return [page, setPage];
}
