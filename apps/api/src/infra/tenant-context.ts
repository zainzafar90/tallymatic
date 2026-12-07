import { and, asc, eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { orgMemberPolicies, rolePermissions, roles, type TallymaticDb } from '@tallymatic/db';
import { getDefaultRolePermissions } from '@tallymatic/shared';
import type { TallymaticAuth } from './auth.js';
import { loadApiConfig } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from './errors.js';

import { mapRoleCapabilities } from './tenant-rbac.helper.js';

export {
  assertActorPermission,
  assertActorRole,
  assertPermissionOrRole,
  mapRoleCapabilities,
  requireOrgAdmin,
  requirePermission,
  requireRoles,
} from './tenant-rbac.helper.js';

export {
  currentFiscalYear,
  resolveTenantDefaultsTx,
  todayIsoDate,
  type TenantDefaults,
} from './tenant-defaults.helper.js';

export type ActorRole = 'owner' | 'manager' | 'clerk' | 'viewer';

export interface AuthenticatedContext {
  organizationId: string;
  actorId: string;
  actorRole: ActorRole;
  canOverrideWarranty: boolean;
  isOrgAdmin?: boolean;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
  permissionAuthorized?: boolean;
}

export interface ApiEnv {
  Variables: AuthenticatedContext;
}

export type SessionResolver = (c: Context<ApiEnv>) => Promise<AuthenticatedContext | null>;

export interface TenantMiddlewareOptions {
  auth?: TallymaticAuth | null;
  adminDb: TallymaticDb;
  resolveSession?: SessionResolver;
  devFallbackSession?: AuthenticatedContext;
}

const PUBLIC_API_PREFIXES = [
  '/api/health',
  '/api/public/',
  '/api/auth/',
  '/api/session',
  '/api/onboarding/',
  '/api/openapi.json',
];

function isPublicApiPath(path: string): boolean {
  return PUBLIC_API_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix));
}

export function tenantContextMiddleware(options: TenantMiddlewareOptions): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (isPublicApiPath(c.req.path)) {
      await next();

      return;
    }

    let resolved: AuthenticatedContext | null = null;
    let hasAuthenticatedSession = false;

    if (options.resolveSession) {
      resolved = await options.resolveSession(c);
    } else if (options.auth) {
      const session = await options.auth.getSession(c.req.raw.headers);
      const userId = session?.user?.id;
      const activeOrgId = session?.session?.activeOrganizationId ?? undefined;

      if (userId) {
        hasAuthenticatedSession = true;
        const whereClause = activeOrgId
          ? and(
              eq(orgMemberPolicies.userId, userId),
              eq(orgMemberPolicies.organizationId, activeOrgId),
              eq(orgMemberPolicies.status, 'active')
            )
          : and(eq(orgMemberPolicies.userId, userId), eq(orgMemberPolicies.status, 'active'));
        const [membership] = await options.adminDb
          .select()
          .from(orgMemberPolicies)
          .where(whereClause)
          .orderBy(asc(orgMemberPolicies.createdAt), asc(orgMemberPolicies.id))
          .limit(1);

        if (!membership) {
          throw new ForbiddenError('Authenticated user has no active membership in this organization');
        }

        const [roleRow] = await options.adminDb
          .select()
          .from(roles)
          .where(and(eq(roles.id, membership.roleId), eq(roles.organizationId, membership.organizationId)))
          .limit(1);
        const allowlist = Array.isArray(membership.ipAllowlist) ? membership.ipAllowlist : [];

        if (allowlist.length > 0 && !membership.isOrgAdmin) {
          const trustHops = loadApiConfig().trustProxyHops;
          let clientIp = '';

          if (trustHops > 0) {
            const chain = (c.req.header('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

            clientIp = chain[Math.max(0, chain.length - trustHops)] ?? '';
          }

          if (!clientIp || !allowlist.includes(clientIp)) {
            throw new ForbiddenError('Client IP address is not on organization member allowlist');
          }
        }

        const permRows = await options.adminDb
          .select()
          .from(rolePermissions)
          .where(and(eq(rolePermissions.organizationId, membership.organizationId), eq(rolePermissions.roleId, membership.roleId)));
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

        resolved = {
          organizationId: membership.organizationId,
          actorId: userId,
          actorRole: caps.actorRole,
          canOverrideWarranty: caps.canOverrideWarranty,
          isOrgAdmin: membership.isOrgAdmin,
          hideCostAndMargin: membership.hideCostAndMargin,
          permissions,
        };
      }
    }

    /* Never fall back when a real session exists without org membership */
    if (!resolved && !hasAuthenticatedSession && options.devFallbackSession) {
      resolved = options.devFallbackSession;
    }

    if (!resolved) {
      throw new UnauthorizedError('Valid authenticated session with active organization membership is required');
    }

    c.set('organizationId', resolved.organizationId);
    c.set('actorId', resolved.actorId);
    c.set('actorRole', resolved.actorRole);
    c.set('canOverrideWarranty', resolved.canOverrideWarranty);
    c.set('isOrgAdmin', resolved.isOrgAdmin ?? resolved.actorRole === 'owner');
    c.set('hideCostAndMargin', resolved.hideCostAndMargin ?? false);
    c.set('permissions', resolved.permissions);
    c.set('permissionAuthorized', false);

    await next();
  };
}
