import { and, eq } from 'drizzle-orm';
import {
  auditLogs,
  orgMemberPolicies,
  rolePermissions,
  roles,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { UpdateRoleInput } from '@tallymatic/shared';
import { ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';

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
