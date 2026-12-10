import type { Context, MiddlewareHandler } from 'hono';
import type { TallymaticDb } from '@tallymatic/db';
import type { TallymaticAuth } from './auth.js';
import { withTenantTx } from '@tallymatic/db';
import { loadApiConfig } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from './errors.js';
import { assertOrgBranchTx, runWithRequestBranch } from './request-branch.js';
import { resolveActiveMembershipTx } from '../modules/tenant/session-membership.helper.js';

export {
  assertActorPermission,
  assertActorRole,
  assertAnyPermission,
  assertPermissionOrRole,
  canActorViewPublicKhata,
  hasActorPermission,
  mapRoleCapabilities,
  requireAnyPermission,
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
  Variables: AuthenticatedContext & {
    requestId?: string;
  };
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
        const resolvedMember = await resolveActiveMembershipTx(
          options.adminDb,
          userId,
          activeOrgId,
          session?.session?.id
        );

        if (!resolvedMember) {
          throw new ForbiddenError('Authenticated user has no active membership in this organization');
        }

        const { membership, actorRole, canOverrideWarranty, permissions } = resolvedMember;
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

        resolved = {
          organizationId: membership.organizationId,
          actorId: userId,
          actorRole,
          canOverrideWarranty,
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

    const branchHeader = c.req.header('x-branch-id')?.trim() || undefined;

    const orgId = resolved.organizationId;

    if (branchHeader) {
      await withTenantTx(options.adminDb, orgId, (tx) =>
        assertOrgBranchTx(tx, orgId, branchHeader, { activeOnly: true })
      );
    }

    await runWithRequestBranch(branchHeader, () => next());
  };
}
