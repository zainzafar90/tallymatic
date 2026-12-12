import { and, asc, eq } from 'drizzle-orm';
import {
  auditLogs,
  orgMemberPolicies,
  rolePermissions,
  roles,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type {
  CreateRoleInput,
  SetRolePermissionsInput,
  UpdateMemberPolicyInput,
} from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { materializeBuiltInRolePermissionsTx } from './role-defaults.helper.js';
import { lockAudit, requireCurrentLock } from './member-locks.service.js';

export async function createRole(
  db: TezAccountDb,
  input: CreateRoleInput & { organizationId: string; actorId?: string; actorIsOrgAdmin?: boolean }
) {
  if (input.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can create roles');
  }

  return withTenantTx(db, input.organizationId, async (tx) => {
    const [role] = await tx
      .insert(roles)
      .values({
        organizationId: input.organizationId,
        name: input.name,
        description: input.description ?? null,
        isSystemTemplate: false,
      })
      .returning();

    if (!role) {
      throw new DomainError('Failed to create role', 500, 'ROLE_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'role',
      entityId: role.id,
      diffJson: { name: role.name },
    });

    return { role: { id: role.id, name: role.name, description: role.description } };
  });
}

export async function setRolePermissions(
  db: TezAccountDb,
  input: SetRolePermissionsInput & {
    organizationId: string;
    roleId: string;
    actorId?: string;
    actorIsOrgAdmin?: boolean;
  }
) {
  if (input.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can update role permissions');
  }

  return withTenantTx(db, input.organizationId, async (tx) => {
    const [role] = await tx
      .select()
      .from(roles)
      .where(and(eq(roles.id, input.roleId), eq(roles.organizationId, input.organizationId)))
      .limit(1);

    if (!role) {
      throw new NotFoundError('Role not found');
    }

    await materializeBuiltInRolePermissionsTx(tx, input.organizationId, role);

    for (const item of input.permissions) {
      await tx
        .insert(rolePermissions)
        .values({
          organizationId: input.organizationId,
          roleId: role.id,
          permissionGroup: item.permissionGroup,
          resourceKey: item.resourceKey,
          actionsJson: item.actions,
        })
        .onConflictDoUpdate({
          target: [rolePermissions.roleId, rolePermissions.resourceKey],
          set: { actionsJson: item.actions, permissionGroup: item.permissionGroup },
        });
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'update',
      entityType: 'role_permissions',
      entityId: role.id,
      diffJson: { roleName: role.name, updatedScopes: input.permissions.length },
    });

    return { roleId: role.id, updatedScopes: input.permissions.length };
  });
}

export async function updateMemberPolicy(
  db: TezAccountDb,
  input: UpdateMemberPolicyInput & {
    organizationId: string;
    targetUserId: string;
    actorId?: string;
    actorIsOrgAdmin?: boolean;
  }
) {
  if (input.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can update member policies');
  }

  return withTenantTx(db, input.organizationId, async (tx) => {
    const allPolicies = await tx
      .select()
      .from(orgMemberPolicies)
      .where(eq(orgMemberPolicies.organizationId, input.organizationId))
      .orderBy(asc(orgMemberPolicies.id))
      .for('update');
    const existing = allPolicies.find((p) => p.userId === input.targetUserId);

    if (!existing) {
      throw new NotFoundError('Member policy not found in organization');
    }

    requireCurrentLock(existing, input.expectedLock);

    const nextStatus = input.status ?? existing.status;

    if (existing.isOrgAdmin && nextStatus !== 'active') {
      const activeAdmins = allPolicies.filter((p) => p.isOrgAdmin && p.status === 'active');

      if (activeAdmins.length <= 1) {
        throw new StateConflictError(
          'Cannot deactivate the last active organization admin',
          'LAST_ADMIN_LOCKOUT'
        );
      }
    }

    const nextLockMode = input.lockMode ?? existing.lockMode;
    const nextFixedLockDate =
      input.fixedLockDate !== undefined ? input.fixedLockDate : existing.fixedLockDate;

    if (nextLockMode === 'fixed_date' && !nextFixedLockDate) {
      throw new DomainError(
        'fixed_date lock mode requires a valid fixedLockDate',
        400,
        'MISSING_FIXED_LOCK_DATE'
      );
    }

    if (input.roleId) {
      const [role] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.id, input.roleId), eq(roles.organizationId, input.organizationId)))
        .limit(1);

      if (!role) {
        throw new NotFoundError('Target role not found in organization');
      }
    }

    const [updated] = await tx
      .update(orgMemberPolicies)
      .set({
        roleId: input.roleId ?? existing.roleId,
        lockMode: nextLockMode,
        fixedLockDate: nextLockMode === 'fixed_date' ? nextFixedLockDate : null,
        rollingUnlockDays: nextLockMode === 'rolling_days' ? (input.rollingUnlockDays ?? existing.rollingUnlockDays) : 0,
        fixedSaleRate: input.fixedSaleRate ?? existing.fixedSaleRate,
        fixedDiscount: input.fixedDiscount ?? existing.fixedDiscount,
        restrictAboveCreditLimit: input.restrictAboveCreditLimit ?? existing.restrictAboveCreditLimit,
        hideCostAndMargin: input.hideCostAndMargin ?? existing.hideCostAndMargin,
        status: nextStatus,
      })
      .where(eq(orgMemberPolicies.id, existing.id))
      .returning();

    if (!updated) {
      throw new DomainError('Failed to update member policy', 500, 'POLICY_UPDATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'update',
      entityType: 'org_member_policy',
      entityId: updated.id,
      diffJson: {
        targetUserId: input.targetUserId,
        ...lockAudit(updated, existing),
        status: updated.status,
      },
    });

    return {
      policy: {
        userId: updated.userId,
        lockMode: updated.lockMode,
        fixedLockDate: updated.fixedLockDate,
        rollingUnlockDays: updated.rollingUnlockDays,
        hideCostAndMargin: updated.hideCostAndMargin,
        restrictAboveCreditLimit: updated.restrictAboveCreditLimit,
      },
    };
  });
}
