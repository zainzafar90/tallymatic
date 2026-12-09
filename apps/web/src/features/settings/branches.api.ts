import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';

export interface BranchDto {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  isDefault: boolean;
  status: string;
}

export interface BranchDetailsInput {
  name: string;
  phone: string;
  address: string;
}

export interface BranchUpdateInput extends Partial<BranchDetailsInput> {
  isDefault?: boolean;
  status?: 'active' | 'inactive';
}

const BRANCHES_KEY = ['organization-branches'] as const;

export function useBranchesQuery() {
  return useQuery({
    queryKey: BRANCHES_KEY,
    queryFn: () => requestJson<{ branches: BranchDto[] }>('/api/organization/branches', { branchId: null }),
  });
}

function useRefreshBranches() {
  const qc = useQueryClient();

  return () => {
    void qc.invalidateQueries({ queryKey: BRANCHES_KEY });
    void qc.invalidateQueries({ queryKey: queryKeys.khata });
  };
}

export function useCreateBranchMutation() {
  const refresh = useRefreshBranches();

  return useMutation({
    mutationFn: (payload: BranchDetailsInput & { code: string; isDefault: boolean }) =>
      requestJson<{ ok: boolean }>('/api/organization/branches', {
        method: 'POST',
        branchId: null,
        body: JSON.stringify(payload),
      }),
    onSuccess: refresh,
  });
}

export function useUpdateBranchMutation() {
  const refresh = useRefreshBranches();

  return useMutation({
    mutationFn: (vars: { id: string; payload: BranchUpdateInput }) =>
      requestJson<{ ok: boolean }>(`/api/organization/branches/${vars.id}`, {
        method: 'PATCH',
        branchId: null,
        body: JSON.stringify(vars.payload),
      }),
    onSuccess: refresh,
  });
}
