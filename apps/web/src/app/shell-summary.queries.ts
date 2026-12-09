import { useQuery } from '@tanstack/react-query';
import type { BranchOption } from './active-branch';
import { requestJson } from './http-client';
import { queryKeys } from './query-keys';

export interface ShellSummary {
  atRiskLots: number;
  branches?: BranchOption[];
}

export function useShellSummary(enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.khata, 'shell-summary'],
    queryFn: () => requestJson<ShellSummary>('/api/shell/summary', { branchId: null }),
    enabled,
    staleTime: 60_000,
  });
}
