import { useQuery } from '@tanstack/react-query';
import { requestJson } from './http-client';
import { queryKeys } from './query-keys';

export interface ShellSummary {
  atRiskLots: number;
}

export function useShellSummary(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.khata, 'shell-summary'],
    queryFn: () => requestJson<ShellSummary>('/api/shell/summary'),
    enabled,
    staleTime: 60_000,
  });
}
