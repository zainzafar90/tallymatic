import { and, eq } from 'drizzle-orm';
import { rolePermissions, type TezAccountTx } from '@tezaccount/db';
import { getDefaultRolePermissions } from '@tezaccount/shared';

export async function materializeBuiltInRolePermissionsTx(
  tx: TezAccountTx,
  organizationId: string,
  role: { id: string; name: string; isSystemTemplate: boolean }
): Promise<void> {
  if (!role.isSystemTemplate) {
    return;
  }

  const [existing] = await tx
    .select({ id: rolePermissions.id })
    .from(rolePermissions)
    .where(and(eq(rolePermissions.organizationId, organizationId), eq(rolePermissions.roleId, role.id)))
    .limit(1);

  if (existing) {
    return;
  }

  const defaults = getDefaultRolePermissions(role.name);

  if (defaults.length === 0) {
    return;
  }

  await tx
    .insert(rolePermissions)
    .values(
      defaults.map((d) => ({
        organizationId,
        roleId: role.id,
        permissionGroup: d.permissionGroup,
        resourceKey: d.resourceKey,
        actionsJson: d.actions,
      }))
    )
    .onConflictDoNothing();
}
