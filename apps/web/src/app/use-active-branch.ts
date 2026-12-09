import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSessionQuery } from '../features/auth/auth.queries';
import {
  bindActiveBranchOrg,
  getActiveBranchId,
  resolveActiveBranch,
  resolvePostingBranchId,
  setActiveBranchId,
  subscribeActiveBranch,
  type BranchOption,
} from './active-branch';
import { useShellSummary } from './shell-summary.queries';

export interface ActiveBranchState {
  branches: BranchOption[];
  hasMultipleBranches: boolean;
  activeBranch: BranchOption | null;
  postingBranchId: string | null;
  selectBranch: (branchId: string | null) => void;
}

const NO_BRANCHES: BranchOption[] = [];

export function useActiveBranch(): ActiveBranchState {
  const qc = useQueryClient();
  const session = useSessionQuery();
  const orgId = session.data?.organization?.id ?? '';
  const summary = useShellSummary(Boolean(orgId));

  bindActiveBranchOrg(orgId);

  const storedId = useSyncExternalStore(subscribeActiveBranch, getActiveBranchId, getActiveBranchId);
  const branches = summary.data?.branches ?? NO_BRANCHES;
  const loaded = summary.data !== undefined;
  const activeBranch = resolveActiveBranch(storedId, branches);

  useEffect(() => {
    const wantedId = activeBranch?.id ?? null;

    if (loaded && wantedId !== storedId) {
      setActiveBranchId(wantedId, storedId !== null);
      void qc.invalidateQueries();
    }
  }, [loaded, storedId, activeBranch, qc]);

  const selectBranch = useCallback(
    (branchId: string | null) => {
      setActiveBranchId(branchId);
      void qc.invalidateQueries();
    },
    [qc]
  );

  return {
    branches,
    hasMultipleBranches: branches.length > 1,
    activeBranch,
    postingBranchId: resolvePostingBranchId(activeBranch, storedId, loaded),
    selectBranch,
  };
}
