import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  fetchGovernanceOverview,
  patchMemberPolicy,
  patchTaskStatus,
  postApprovalDecision,
  postRole,
  postTask,
} from './governance.api';

export function useGovernanceOverview() {
  return useQuery({ queryKey: queryKeys.governanceOverview, queryFn: fetchGovernanceOverview });
}

export function useGovernanceMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.governanceOverview });
  };

  return {
    createRole: useMutation({ mutationFn: postRole, onSuccess: invalidate }),
    updatePolicy: useMutation({
      mutationFn: (vars: { userId: string; payload: Record<string, unknown> }) =>
        patchMemberPolicy(vars.userId, vars.payload),
      onSuccess: invalidate,
    }),
    decideApproval: useMutation({
      mutationFn: (vars: { approvalId: string; decision: 'approved' | 'rejected' }) =>
        postApprovalDecision(vars.approvalId, vars.decision),
      onSuccess: invalidate,
    }),
    createTask: useMutation({ mutationFn: postTask, onSuccess: invalidate }),
    updateTask: useMutation({
      mutationFn: (vars: { taskId: string; status: 'open' | 'in_progress' | 'done' }) =>
        patchTaskStatus(vars.taskId, vars.status),
      onSuccess: invalidate,
    }),
  };
}
