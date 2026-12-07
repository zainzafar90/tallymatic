import { and, eq } from 'drizzle-orm';
import {
  auditLogs,
  orgMemberPolicies,
  rolePermissions,
  roles,
  users,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { CreateMemberInput, UpdateRoleInput } from '@tallymatic/shared';
import { DomainError, ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';

export async function addOrgMember(
  db: TallymaticDb,
  adminDb: TallymaticDb,
  input: CreateMemberInput & { organizationId: string; actorId?: string; actorIsOrgAdmin?: boolean }
) {
  if (input.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can add team members');
  }

  if (input.lockMode === 'fixed_date' && !input.fixedLockDate) {
    throw new DomainError('Choose a lock date when using fixed date lock', 400, 'MISSING_FIXED_LOCK_DATE');
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const [existingUser] = await adminDb
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  let userId = existingUser?.id;

  if (!userId) {
    const [created] = await adminDb
      .insert(users)
      .values({ email: normalizedEmail, name: input.name.trim(), preferredLens: 'erp', preferredLocale: 'en' })
      .returning({ id: users.id });

    if (!created) {
      throw new DomainError('Failed to create user profile', 500, 'USER_CREATE_FAILED');
    }

    userId = created.id;
  }

  return withTenantTx(db, input.organizationId, async (tx) => {
    const [role] = await tx
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(and(eq(roles.id, input.roleId), eq(roles.organizationId, input.organizationId)))
      .limit(1);

    if (!role) {
      throw new NotFoundError('Selected role not found');
    }

    const [dup] = await tx
      .select({ id: orgMemberPolicies.id })
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.organizationId, input.organizationId), eq(orgMemberPolicies.userId, userId)))
      .limit(1);

    if (dup) {
      throw new StateConflictError('This email is already a member of your organization', 'MEMBER_ALREADY_EXISTS');
    }

    const [policy] = await tx
      .insert(orgMemberPolicies)
      .values({
        organizationId: input.organizationId,
        userId,
        roleId: role.id,
        isOrgAdmin: input.isOrgAdmin,
        lockMode: input.lockMode,
        fixedLockDate: input.lockMode === 'fixed_date' ? (input.fixedLockDate ?? null) : null,
        rollingUnlockDays: input.lockMode === 'rolling_days' ? input.rollingUnlockDays : 0,
        fixedSaleRate: input.fixedSaleRate,
        fixedDiscount: input.fixedDiscount,
        restrictAboveCreditLimit: input.restrictAboveCreditLimit,
        hideCostAndMargin: input.hideCostAndMargin,
        status: 'active',
      })
      .returning();

    if (!policy) {
      throw new DomainError('Failed to add team member', 500, 'MEMBER_ADD_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'org_member_policy',
      entityId: policy.id,
      diffJson: { email: normalizedEmail, name: input.name, role: role.name },
    });

    return { member: { policyId: policy.id, userId, email: normalizedEmail, name: input.name, roleName: role.name } };
  });
}

export async function updateRoleDetails(
  db: TallymaticDb,
  input: UpdateRoleInput & { organizationId: string; roleId: string; actorId?: string; actorIsOrgAdmin?: boolean }
) {
  if (input.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can edit roles');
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

    if (role.isSystemTemplate) {
      throw new StateConflictError('Built-in system roles cannot be renamed', 'SYSTEM_ROLE_LOCKED');
    }

    const [updated] = await tx
      .update(roles)
      .set({ name: input.name, description: input.description ?? null })
      .where(eq(roles.id, role.id))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'update',
      entityType: 'role',
      entityId: role.id,
      diffJson: { name: input.name },
    });

    return { role: { id: updated?.id ?? role.id, name: updated?.name ?? input.name, description: updated?.description ?? null } };
  });
}

export async function deleteCustomRole(
  db: TallymaticDb,
  params: { organizationId: string; roleId: string; actorId?: string; actorIsOrgAdmin?: boolean }
) {
  if (params.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can delete roles');
  }

  return withTenantTx(db, params.organizationId, async (tx) => {
    const [role] = await tx
      .select()
      .from(roles)
      .where(and(eq(roles.id, params.roleId), eq(roles.organizationId, params.organizationId)))
      .limit(1);

    if (!role) {
      throw new NotFoundError('Role not found');
    }

    if (role.isSystemTemplate) {
      throw new StateConflictError('Built-in system roles cannot be deleted', 'SYSTEM_ROLE_LOCKED');
    }

    const [assigned] = await tx
      .select({ id: orgMemberPolicies.id })
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.organizationId, params.organizationId), eq(orgMemberPolicies.roleId, role.id)))
      .limit(1);

    if (assigned) {
      throw new StateConflictError('Reassign team members before deleting this role', 'ROLE_IN_USE');
    }

    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
    await tx.delete(roles).where(eq(roles.id, role.id));
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'delete',
      entityType: 'role',
      entityId: role.id,
      diffJson: { deletedRole: role.name },
    });

    return { deleted: true, roleId: role.id };
  });
}
