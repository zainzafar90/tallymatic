import { requestJson } from '../../app/http-client';

export interface GovernanceOverviewDto {
  today: string;
  permissionScopeCount: number;
  permissionCatalog: Array<{ group: string; resourceKey: string; label: string; actions: string[] }>;
  roles: Array<{
    id: string;
    name: string;
    description: string | null;
    isSystemTemplate: boolean;
    permissions: Array<{ permissionGroup: string; resourceKey: string; actions: string[] }>;
  }>;
  members: Array<{
    policyId: string;
    userId: string;
    name: string;
    email: string;
    twoFactorEnabled: boolean;
    roleId: string;
    roleName: string;
    isOrgAdmin: boolean;
    lockMode: string;
    fixedLockDate: string | null;
    rollingUnlockDays: number;
    fixedSaleRate: boolean;
    restrictAboveCreditLimit: boolean;
    hideCostAndMargin: boolean;
    status: string;
  }>;
  approvals: Array<{
    id: string;
    entityType: string;
    entityId: string;
    status: string;
    notes: string | null;
    requestedByName: string;
    decidedByName: string | null;
    createdAt: string;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    description: string | null;
    assigneeName: string;
    dueDate: string | null;
    status: string;
  }>;
  auditLogs: Array<{
    id: string;
    eventType: string;
    entityType: string;
    actorName: string;
    createdAt: string;
  }>;
}

export function fetchGovernanceOverview(): Promise<GovernanceOverviewDto> {
  return requestJson<GovernanceOverviewDto>('/api/governance/overview');
}

export function postRole(payload: { name: string; description?: string }) {
  return requestJson<{ ok: boolean }>('/api/governance/roles', { method: 'POST', body: JSON.stringify(payload) });
}

export function patchMemberPolicy(userId: string, payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>(`/api/governance/members/${userId}/policy`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function postApprovalDecision(approvalId: string, decision: 'approved' | 'rejected') {
  return requestJson<{ ok: boolean }>(`/api/governance/approvals/${approvalId}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  });
}

export function postTask(payload: { title: string; dueDate?: string }) {
  return requestJson<{ ok: boolean }>('/api/governance/tasks', { method: 'POST', body: JSON.stringify(payload) });
}

export function patchTaskStatus(taskId: string, status: 'open' | 'in_progress' | 'done') {
  return requestJson<{ ok: boolean }>(`/api/governance/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}
