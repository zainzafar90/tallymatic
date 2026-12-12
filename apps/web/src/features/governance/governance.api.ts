import { requestJson } from '../../app/http-client';

export interface GovernanceRoleDto {
  id: string;
  name: string;
  description: string | null;
  isSystemTemplate: boolean;
  permissions: Array<{ permissionGroup: string; resourceKey: string; actions: string[] }>;
}

export interface GovernanceMemberDto {
  policyId: string;
  userId: string;
  name: string;
  email: string;
  twoFactorEnabled: boolean;
  roleId: string;
  roleName: string;
  isOrgAdmin: boolean;
  lockMode: 'none' | 'fixed_date' | 'rolling_days';
  fixedLockDate: string | null;
  rollingUnlockDays: number;
  fixedSaleRate: boolean;
  fixedDiscount: boolean;
  restrictAboveCreditLimit: boolean;
  hideCostAndMargin: boolean;
  status: 'active' | 'inactive';
}

export interface GovernanceTaskDto {
  id: string;
  title: string;
  description: string | null;
  assigneeId: string | null;
  assigneeName: string;
  dueDate: string | null;
  status: 'open' | 'in_progress' | 'done';
  createdAt?: string;
}

export interface GovernanceApprovalDto {
  id: string;
  entityType: string;
  entityId: string;
  status: string;
  notes: string | null;
  requestedByName: string;
  decidedByName: string | null;
  createdAt: string;
}

export interface AuditLogRowDto {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  actorName: string;
  diffJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface GovernanceOverviewDto {
  today: string;
  permissionScopeCount: number;
  permissionCatalog: Array<{ group: string; resourceKey: string; label: string; actions: string[] }>;
  roles: GovernanceRoleDto[];
  members: GovernanceMemberDto[];
  approvals: GovernanceApprovalDto[];
  tasks: GovernanceTaskDto[];
  auditLogs: AuditLogRowDto[];
}

export interface TasksWorkspaceDto {
  today: string;
  members: Array<{ userId: string; name: string; roleName: string }>;
  tasks: GovernanceTaskDto[];
  approvals: GovernanceApprovalDto[];
}

export function fetchGovernanceOverview(signal?: AbortSignal): Promise<GovernanceOverviewDto> {
  return requestJson<GovernanceOverviewDto>('/api/governance/overview', { signal });
}

export function fetchTasksWorkspace(signal?: AbortSignal): Promise<TasksWorkspaceDto> {
  return requestJson<TasksWorkspaceDto>('/api/governance/tasks', { signal });
}

export function fetchAuditLogs(filters: {
  entityType?: string;
  eventType?: string;
  auditUserId?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
  offset?: number;
}): Promise<{ total: number; rows: AuditLogRowDto[] }> {
  const qs = new URLSearchParams();

  if (filters.limit !== undefined) {
    qs.set('limit', String(filters.limit));
    qs.set('offset', String(filters.offset ?? 0));
  }

  if (filters.entityType) {
    qs.set('entityType', filters.entityType);
  }

  if (filters.eventType) {
    qs.set('eventType', filters.eventType);
  }

  if (filters.auditUserId) {
    qs.set('auditUserId', filters.auditUserId);
  }

  if (filters.fromDate) {
    qs.set('fromDate', filters.fromDate);
  }

  if (filters.toDate) {
    qs.set('toDate', filters.toDate);
  }

  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson<{ total: number; rows: AuditLogRowDto[] }>(`/api/governance/audit-logs${suffix}`);
}

export function postRole(payload: { name: string; description?: string }) {
  return requestJson<{ ok: boolean }>('/api/governance/roles', { method: 'POST', body: JSON.stringify(payload) });
}

export function patchRole(roleId: string, payload: { name: string; description?: string | null }) {
  return requestJson<{ ok: boolean }>(`/api/governance/roles/${roleId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteRoleApi(roleId: string) {
  return requestJson<{ ok: boolean }>(`/api/governance/roles/${roleId}`, { method: 'DELETE' });
}

export function putRolePermissions(
  roleId: string,
  permissions: Array<{ permissionGroup: string; resourceKey: string; actions: string[] }>
) {
  return requestJson<{ ok: boolean; updatedScopes: number }>(`/api/governance/roles/${roleId}/permissions`, {
    method: 'PUT',
    body: JSON.stringify({ permissions }),
  });
}

export function postMember(payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean; member?: { temporaryPassword?: string | null } }>('/api/governance/members', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchMemberPolicy(userId: string, payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>(`/api/governance/members/${userId}/policy`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function postApprovalDecision(approvalId: string, decision: 'approved' | 'rejected', notes?: string) {
  return requestJson<{ ok: boolean }>(`/api/governance/approvals/${approvalId}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision, notes: notes || undefined }),
  });
}

export function postTask(payload: { title: string; description?: string; assigneeId?: string; dueDate?: string }) {
  return requestJson<{ ok: boolean }>('/api/governance/tasks', { method: 'POST', body: JSON.stringify(payload) });
}

export function patchTask(taskId: string, payload: Record<string, unknown>) {
  return requestJson<{ ok: boolean }>(`/api/governance/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteTaskApi(taskId: string) {
  return requestJson<{ ok: boolean }>(`/api/governance/tasks/${taskId}`, { method: 'DELETE' });
}
