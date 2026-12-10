import { and, asc, eq } from 'drizzle-orm';
import {
  authSessions,
  orgMemberPolicies,
  rolePermissions,
  roles,
  type TezAccountDb,
} from '@tezaccount/db';
import { getDefaultRolePermissions } from '@tezaccount/shared';
import { mapRoleCapabilities, type ActorRole } from '../../infra/tenant-context.js';

export interface ResolvedTenantMembership {
  membership: typeof orgMemberPolicies.$inferSelect;
  roleName: string;
  actorRole: ActorRole;
  canOverrideWarranty: boolean;
  canViewCost: boolean;
  permissions: Record<string, string[]>;
}

export async function resolveActiveMembershipTx(
  adminDb: TezAccountDb,
  userId: string,
  requestedOrgId?: string | null,
  sessionId?: string | null
): Promise<ResolvedTenantMembership | null> {
  let membership: typeof orgMemberPolicies.$inferSelect | undefined;

  if (requestedOrgId) {
    [membership] = await adminDb
      .select()
      .from(orgMemberPolicies)
      .where(
        and(
          eq(orgMemberPolicies.userId, userId),
          eq(orgMemberPolicies.organizationId, requestedOrgId),
          eq(orgMemberPolicies.status, 'active')
        )
      )
      .limit(1);
  }

  if (!membership) {
    [membership] = await adminDb
      .select()
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.userId, userId), eq(orgMemberPolicies.status, 'active')))
      .orderBy(asc(orgMemberPolicies.createdAt), asc(orgMemberPolicies.id))
      .limit(1);

    if (membership && sessionId && membership.organizationId !== requestedOrgId) {
      await adminDb
        .update(authSessions)
        .set({ activeOrganizationId: membership.organizationId, updatedAt: new Date() })
        .where(and(eq(authSessions.id, sessionId), eq(authSessions.userId, userId)));
    }
  }

  if (!membership) {
    return null;
  }

  const [[roleRow], permRows] = await Promise.all([
    adminDb
      .select({ name: roles.name, isSystemTemplate: roles.isSystemTemplate })
      .from(roles)
      .where(and(eq(roles.id, membership.roleId), eq(roles.organizationId, membership.organizationId)))
      .limit(1),
    adminDb
      .select({ resourceKey: rolePermissions.resourceKey, actionsJson: rolePermissions.actionsJson })
      .from(rolePermissions)
      .where(and(eq(rolePermissions.organizationId, membership.organizationId), eq(rolePermissions.roleId, membership.roleId))),
  ]);

  const permissions: Record<string, string[]> = {};

  if (permRows.length > 0) {
    for (const pr of permRows) {
      permissions[pr.resourceKey] = pr.actionsJson;
    }
  } else if (roleRow?.isSystemTemplate) {
    for (const pr of getDefaultRolePermissions(roleRow.name)) {
      permissions[pr.resourceKey] = pr.actions;
    }
  }

  const caps = membership.isOrgAdmin
    ? { actorRole: 'owner' as const, canOverrideWarranty: true }
    : mapRoleCapabilities(roleRow?.name, permissions, roleRow?.isSystemTemplate === true);
  const canViewCost =
    !membership.hideCostAndMargin &&
    (membership.isOrgAdmin ||
      caps.actorRole === 'owner' ||
      Boolean(permissions.cost_visibility?.includes('view')) ||
      membership.showLastPurchasePrice);

  return {
    membership,
    roleName: roleRow?.name ?? caps.actorRole,
    actorRole: caps.actorRole,
    canOverrideWarranty: caps.canOverrideWarranty,
    canViewCost,
    permissions,
  };
}
