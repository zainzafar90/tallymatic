import { asc, desc, inArray } from 'drizzle-orm';
import {
  approvalRequests,
  auditLogs,
  DEFAULT_ROLE_TEMPLATES,
  orgMemberPolicies,
  rolePermissions,
  roles,
  tasks,
  users,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { getDefaultRolePermissions, RBAC_PERMISSION_CATALOG } from '@tezaccount/shared';
import { hasActorPermission, todayIsoDate, type ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export async function getGovernanceOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; isOrgAdmin?: boolean; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCostPolicy = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions)
        : false;
      const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
      const canRoles = hasActorPermission(actor, 'roles_rbac', 'view');
      const canMembers = hasActorPermission(actor, 'user_policies', 'view');
      const canApprovals = hasActorPermission(actor, 'approvals_config', 'view');
      const canTasks = hasActorPermission(actor, 'task_center', 'view');
      const canViewAudit =
        !hideCost &&
        (!actor ||
          actor.isOrgAdmin === true ||
          actor.actorRole === 'owner' ||
          (actor.permissions !== undefined
            ? Boolean(actor.permissions.audit_log?.includes('view'))
            : actor.actorRole === 'manager'));
      const [roleRows, permRows, policyRows, approvalRows, taskRows, auditRows] = await Promise.all([
        canRoles || canMembers ? tx.select().from(roles).orderBy(asc(roles.name)) : Promise.resolve([]),
        canRoles ? tx.select().from(rolePermissions) : Promise.resolve([]),
        canMembers || canApprovals || canTasks || canViewAudit ? tx.select().from(orgMemberPolicies).orderBy(asc(orgMemberPolicies.createdAt)) : Promise.resolve([]),
        canApprovals ? tx.select().from(approvalRequests).orderBy(desc(approvalRequests.createdAt)).limit(50) : Promise.resolve([]),
        canTasks ? tx.select().from(tasks).orderBy(asc(tasks.dueDate), desc(tasks.createdAt)).limit(50) : Promise.resolve([]),
        canViewAudit ? tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(60) : Promise.resolve([]),
      ]);

      /* Restrict global users lookup strictly to members of this organization */
      const memberUserIds = [...new Set(policyRows.map((p) => p.userId))];
      const userRows =
        memberUserIds.length > 0
          ? await tx
              .select({ id: users.id, email: users.email, name: users.name, twoFactorEnabled: users.twoFactorEnabled })
              .from(users)
              .where(inArray(users.id, memberUserIds))
          : [];
      const userById = new Map(userRows.map((u) => [u.id, u]));
      const roleNameById = new Map(roleRows.map((r) => [r.id, r.name]));

      const permsByRole = new Map<string, Array<{ permissionGroup: string; resourceKey: string; actions: string[] }>>();

      for (const perm of permRows) {
        const list = permsByRole.get(perm.roleId) ?? [];

        list.push({
          permissionGroup: perm.permissionGroup,
          resourceKey: perm.resourceKey,
          actions: perm.actionsJson,
        });
        permsByRole.set(perm.roleId, list);
      }

      return {
        today: todayIsoDate(),
        permissionScopeCount: RBAC_PERMISSION_CATALOG.length,
        permissionCatalog: RBAC_PERMISSION_CATALOG,
        roles: canRoles
          ? roleRows.map((r) => {
              const savedPerms = permsByRole.get(r.id) ?? [];
              const templateDesc = r.isSystemTemplate
                ? DEFAULT_ROLE_TEMPLATES.find((t) => t.name === r.name)?.description
                : undefined;

              return {
                id: r.id,
                name: r.name,
                description: templateDesc ?? r.description,
                isSystemTemplate: r.isSystemTemplate,
                permissions: savedPerms.length > 0 || !r.isSystemTemplate ? savedPerms : getDefaultRolePermissions(r.name),
              };
            })
          : [],
        members: canMembers
          ? policyRows.map((p) => {
              const user = userById.get(p.userId);

              return {
                policyId: p.id,
                userId: p.userId,
                name: user?.name ?? 'Team Member',
                email: user?.email ?? '',
                twoFactorEnabled: user?.twoFactorEnabled ?? false,
                roleId: p.roleId,
                roleName: roleNameById.get(p.roleId) ?? 'Role',
                isOrgAdmin: p.isOrgAdmin,
                lockMode: p.lockMode,
                fixedLockDate: p.fixedLockDate,
                rollingUnlockDays: p.rollingUnlockDays,
                fixedSaleRate: p.fixedSaleRate,
                fixedDiscount: p.fixedDiscount,
                restrictAboveCreditLimit: p.restrictAboveCreditLimit,
                hideCostAndMargin: p.hideCostAndMargin,
                status: p.status,
              };
            })
          : [],
        approvals: approvalRows.map((a) => ({
          id: a.id,
          entityType: a.entityType,
          entityId: a.entityId,
          status: a.status,
          notes: a.notes,
          requestedByName: a.requestedBy ? (userById.get(a.requestedBy)?.name ?? 'User') : 'System',
          decidedByName: a.decidedBy ? (userById.get(a.decidedBy)?.name ?? 'Manager') : null,
          createdAt: a.createdAt.toISOString(),
          decidedAt: a.decidedAt?.toISOString() ?? null,
        })),
        tasks: taskRows.map((t) => ({
          id: t.id,
          title: t.title,
          description: t.description,
          assigneeId: t.assigneeId,
          assigneeName: t.assigneeId ? (userById.get(t.assigneeId)?.name ?? 'Assigned') : 'Unassigned',
          dueDate: t.dueDate,
          status: t.status,
          createdAt: t.createdAt.toISOString(),
        })),
        auditLogs: auditRows.map((a) => ({
          id: a.id,
          eventType: a.eventType,
          entityType: a.entityType,
          entityId: a.entityId,
          actorName: a.actorId ? (userById.get(a.actorId)?.name ?? a.actorId.slice(0, 8)) : 'System',
          diffJson: a.diffJson,
          createdAt: a.createdAt.toISOString(),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
