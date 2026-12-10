import type { MiddlewareHandler } from 'hono';
import { inferRoleFromPermissions } from '@tallymatic/shared';
import { ForbiddenError } from './errors.js';
import type { ActorRole, ApiEnv } from './tenant-context.js';

const MANAGER_ROLE_NAMES = new Set([
  'manager', 'branch manager', 'store / inventory manager', 'inventory manager',
  'accountant', 'admin', 'owner', 'organization owner',
]);
const CLERK_ROLE_NAMES = new Set([
  'clerk', 'cashier', 'counter cashier', 'pos cashier', 'salesperson', 'data entry', 'staff',
]);

export function mapRoleCapabilities(
  roleName: string | undefined,
  permissions?: Record<string, string[]>,
  isSystemTemplate?: boolean
): {
  actorRole: ActorRole;
  canOverrideWarranty: boolean;
} {
  const normalized = (roleName ?? '').trim().toLowerCase();
  const hasPerms = permissions !== undefined;
  const permWarranty = Boolean(permissions?.warranty_override?.includes('approve'));

  /* Only genuine system roles map by built-in name; custom roles always infer strictly */
  if (isSystemTemplate !== false) {
    if (MANAGER_ROLE_NAMES.has(normalized)) {
      return { actorRole: 'manager', canOverrideWarranty: hasPerms ? permWarranty : true };
    }

    if (CLERK_ROLE_NAMES.has(normalized)) {
      return { actorRole: 'clerk', canOverrideWarranty: permWarranty };
    }
  }

  if (hasPerms && permissions) {
    return inferRoleFromPermissions(permissions);
  }

  return { actorRole: 'viewer', canOverrideWarranty: false };
}

export function assertActorRole(role: ActorRole, ...allowed: ActorRole[]): void {
  if (!allowed.includes(role)) {
    throw new ForbiddenError(`Role "${role}" is not permitted for this operation`);
  }
}

export function requireRoles(...allowed: ActorRole[]): MiddlewareHandler<ApiEnv> {
  const allowedSet = new Set(allowed);

  return async (c, next) => {
    if (c.get('permissionAuthorized')) {
      await next();

      return;
    }

    const role = c.get('actorRole');

    if (!allowedSet.has(role)) {
      throw new ForbiddenError(`Role "${role}" is not permitted for this operation`);
    }

    await next();
  };
}

export function assertActorPermission(
  perms: Record<string, string[]> | undefined,
  isOrgAdmin: boolean | undefined,
  resourceKey: string,
  action: string
): void {
  if (isOrgAdmin || perms === undefined) {
    return;
  }

  const allowed = perms[resourceKey] ?? [];

  if (!allowed.includes(action)) {
    throw new ForbiddenError(`Permission "${resourceKey}:${action}" is required for this operation`);
  }
}

export function assertPermissionOrRole(
  perms: Record<string, string[]> | undefined,
  isOrgAdmin: boolean | undefined,
  actorRole: ActorRole,
  resourceKey: string,
  action: string,
  ...fallbackRoles: ActorRole[]
): void {
  if (isOrgAdmin) {
    return;
  }

  if (perms !== undefined) {
    assertActorPermission(perms, isOrgAdmin, resourceKey, action);

    return;
  }

  assertActorRole(actorRole, ...fallbackRoles);
}

export function requireOrgAdmin(): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (!c.get('isOrgAdmin')) {
      throw new ForbiddenError('Organization admin privileges are required for this operation');
    }

    await next();
  };
}

export function assertAnyPermission(
  perms: Record<string, string[]> | undefined,
  isOrgAdmin: boolean | undefined,
  resourceKeys: readonly string[],
  action: string
): void {
  if (isOrgAdmin || perms === undefined) {
    return;
  }

  const ok = resourceKeys.some((key) => {
    const allowed = perms[key] ?? [];

    return allowed.includes(action) || (action === 'create' && allowed.includes('add'));
  });

  if (!ok) {
    const needed = resourceKeys.map((key) => `${key}:${action}`).join(' or ');

    throw new ForbiddenError(`Permission "${needed}" is required for this operation`);
  }
}

export function requirePermission(resourceKey: string, action: string): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (c.get('isOrgAdmin')) {
      await next();

      return;
    }

    const perms = c.get('permissions');

    /* Enforce explicit role_permissions even when empty for custom roles */
    if (perms !== undefined) {
      const allowed = perms[resourceKey] ?? [];
      const ok = allowed.includes(action) || (action === 'create' && allowed.includes('add'));

      if (!ok) {
        throw new ForbiddenError(`Permission "${resourceKey}:${action}" is required for this operation`);
      }
    }

    await next();
  };
}

export function hasActorPermission(
  actor: { isOrgAdmin?: boolean; permissions?: Record<string, string[]> } | undefined,
  resourceKey: string,
  action: string
): boolean {
  if (!actor || actor.isOrgAdmin || actor.permissions === undefined) {
    return true;
  }

  const allowed = actor.permissions[resourceKey] ?? [];

  return allowed.includes(action) || (action === 'create' && allowed.includes('add'));
}

export function canActorViewPublicKhata(
  actor: { actorRole?: ActorRole; isOrgAdmin?: boolean; permissions?: Record<string, string[]> } | undefined
): boolean {
  if (!actor) {
    return false;
  }

  if (actor.isOrgAdmin) {
    return true;
  }

  if (actor.permissions !== undefined) {
    return Boolean(actor.permissions.public_khata?.includes('view'));
  }

  return actor.actorRole !== 'viewer';
}

export function requireAnyPermission(
  resourceKeys: readonly string[],
  action: string,
  fallbackRoles?: readonly ActorRole[]
): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (c.get('isOrgAdmin')) {
      await next();

      return;
    }

    const perms = c.get('permissions');

    if (perms !== undefined) {
      assertAnyPermission(perms, false, resourceKeys, action);
    } else if (fallbackRoles && fallbackRoles.length > 0) {
      assertActorRole(c.get('actorRole'), ...fallbackRoles);
    }

    await next();
  };
}
