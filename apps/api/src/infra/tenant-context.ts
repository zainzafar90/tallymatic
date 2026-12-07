import { and, asc, eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import {
  branches,
  orgMemberPolicies,
  roles,
  warehouses,
  type TallymaticDb,
  type TallymaticTx,
} from '@tallymatic/db';
import type { TallymaticAuth } from './auth.js';
import { DomainError, ForbiddenError, UnauthorizedError } from './errors.js';

export type ActorRole = 'owner' | 'manager' | 'clerk' | 'viewer';

export interface AuthenticatedContext {
  organizationId: string;
  actorId: string;
  actorRole: ActorRole;
  canOverrideWarranty: boolean;
  isOrgAdmin?: boolean;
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
const MANAGER_ROLE_NAMES = new Set(['manager', 'branch manager', 'accountant', 'admin', 'owner', 'organization owner']);
const CLERK_ROLE_NAMES = new Set(['clerk', 'cashier', 'pos cashier', 'salesperson', 'data entry', 'staff']);

function isPublicApiPath(path: string): boolean {
  return PUBLIC_API_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix));
}

export function mapRoleCapabilities(roleName: string | undefined): {
  actorRole: ActorRole;
  canOverrideWarranty: boolean;
} {
  const normalized = (roleName ?? '').trim().toLowerCase();

  /* Unknown roles fail closed to viewer */
  if (MANAGER_ROLE_NAMES.has(normalized)) {
    return { actorRole: 'manager', canOverrideWarranty: true };
  }

  if (CLERK_ROLE_NAMES.has(normalized)) {
    return { actorRole: 'clerk', canOverrideWarranty: false };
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
    const role = c.get('actorRole');

    if (!allowedSet.has(role)) {
      throw new ForbiddenError(`Role "${role}" is not permitted for this operation`);
    }

    await next();
  };
}

export function requireOrgAdmin(): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (!c.get('isOrgAdmin')) {
      throw new ForbiddenError('Organization admin privileges are required for this operation');
    }

    await next();
  };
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
        const caps = membership.isOrgAdmin
          ? { actorRole: 'owner' as const, canOverrideWarranty: true }
          : mapRoleCapabilities(roleRow?.name);

        resolved = {
          organizationId: membership.organizationId,
          actorId: userId,
          actorRole: caps.actorRole,
          canOverrideWarranty: caps.canOverrideWarranty,
          isOrgAdmin: membership.isOrgAdmin,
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

    await next();
  };
}

export interface TenantDefaults {
  branchId: string;
  mainWarehouseId: string;
  quarantineWarehouseId: string;
}

export async function resolveTenantDefaultsTx(
  tx: TallymaticTx,
  organizationId: string
): Promise<TenantDefaults> {
  const branchRows = await tx.select().from(branches).where(eq(branches.organizationId, organizationId));
  const whRows = await tx.select().from(warehouses).where(eq(warehouses.organizationId, organizationId));

  const branch = branchRows.find((row) => row.isDefault) ?? branchRows[0];
  const mainWh = whRows.find((row) => row.isDefault) ?? whRows.find((row) => row.warehouseType === 'standard');
  const quarantineWh = whRows.find((row) => row.warehouseType === 'quarantine_claim') ?? mainWh;

  if (!branch || !mainWh || !quarantineWh) {
    throw new DomainError(`Tenant ${organizationId} is missing default branch or warehouses`, 400, 'TENANT_INCOMPLETE');
  }

  return {
    branchId: branch.id,
    mainWarehouseId: mainWh.id,
    quarantineWarehouseId: quarantineWh.id,
  };
}

export function todayIsoDate(timeZone = 'Asia/Karachi'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function currentFiscalYear(dateIso = todayIsoDate()): string {
  const year = Number(dateIso.slice(0, 4));
  const month = Number(dateIso.slice(5, 7));

  /* Pakistan fiscal year runs July 1 to June 30 */
  const startYear = month >= 7 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');

  return `FY${startYear}-${endShort}`;
}
