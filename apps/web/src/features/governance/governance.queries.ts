import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../app/query-keys';
import {
  deleteRoleApi,
  deleteTaskApi,
  fetchAuditLogs,
  fetchGovernanceOverview,
  fetchTasksWorkspace,
  patchMemberPolicy,
  patchRole,
  patchTask,
  postApprovalDecision,
  postMember,
  postRole,
  postTask,
  putRolePermissions,
} from './governance.api';

export function useGovernanceOverview() {
  return useQuery({ queryKey: queryKeys.governanceOverview, queryFn: ({ signal }) => fetchGovernanceOverview(signal) });
}

export function useTasksWorkspace() {
  return useQuery({ queryKey: [...queryKeys.governanceOverview, 'tasks'], queryFn: ({ signal }) => fetchTasksWorkspace(signal) });
}

export function useAuditLogs(filters: { entityType?: string; eventType?: string; fromDate?: string; toDate?: string; limit?: number; offset?: number }) {
  return useQuery({
    queryKey: [...queryKeys.governanceOverview, 'audit', filters],
    queryFn: () => fetchAuditLogs(filters),
    placeholderData: keepPreviousData,
  });
}

export function useGovernanceMutations() {
  const qc = useQueryClient();
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.governanceOverview });
  };

  return {
    createRole: useMutation({ mutationFn: postRole, onSuccess: invalidate }),
    updateRole: useMutation({
      mutationFn: (vars: { roleId: string; name: string; description?: string | null }) =>
        patchRole(vars.roleId, { name: vars.name, description: vars.description }),
      onSuccess: invalidate,
    }),
    deleteRole: useMutation({ mutationFn: deleteRoleApi, onSuccess: invalidate }),
    saveRolePermissions: useMutation({
      mutationFn: (vars: {
        roleId: string;
        permissions: Array<{ permissionGroup: string; resourceKey: string; actions: string[] }>;
      }) => putRolePermissions(vars.roleId, vars.permissions),
      onSuccess: invalidate,
    }),
    addMember: useMutation({ mutationFn: postMember, onSuccess: invalidate }),
    updatePolicy: useMutation({
      mutationFn: (vars: { userId: string; payload: Record<string, unknown> }) =>
        patchMemberPolicy(vars.userId, vars.payload),
      onSuccess: invalidate,
    }),
    decideApproval: useMutation({
      mutationFn: (vars: { approvalId: string; decision: 'approved' | 'rejected'; notes?: string }) =>
        postApprovalDecision(vars.approvalId, vars.decision, vars.notes),
      onSuccess: invalidate,
    }),
    createTask: useMutation({ mutationFn: postTask, onSuccess: invalidate }),
    updateTask: useMutation({
      mutationFn: (vars: { taskId: string; payload: Record<string, unknown> }) =>
        patchTask(vars.taskId, vars.payload),
      onSuccess: invalidate,
    }),
    deleteTask: useMutation({ mutationFn: deleteTaskApi, onSuccess: invalidate }),
  };
}
