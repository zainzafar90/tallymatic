import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { and, asc, eq } from 'drizzle-orm';
import {
  orgMemberPolicies,
  organizations,
  rolePermissions,
  roles,
  users,
  type TallymaticDb,
} from '@tallymatic/db';
import { getDefaultRolePermissions, onboardOrganizationSchema } from '@tallymatic/shared';
import type { TallymaticAuth } from '../../infra/auth.js';
import { UnauthorizedError } from '../../infra/errors.js';
import {
  mapRoleCapabilities,
  type ApiEnv,
  type AuthenticatedContext,
} from '../../infra/tenant-context.js';
import { onboardUserOrganization } from './onboarding.service.js';

export interface SessionRoutesOptions {
  auth: TallymaticAuth | null;
  adminDb: TallymaticDb;
  devFallbackSession?: AuthenticatedContext;
}

export function createSessionRoutes(options: SessionRoutesOptions) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/session',
      tags: ['Session'],
      responses: {
        200: { description: 'Current authenticated user and active organization' },
        401: { description: 'Unauthenticated' },
      },
    }),
    async (c) => {
      const authSession = options.auth ? await options.auth.getSession(c.req.raw.headers) : null;
      const realUserId = authSession?.user?.id;

      if (realUserId) {
        const [userRow] = await options.adminDb
          .select({ id: users.id, email: users.email, name: users.name })
          .from(users)
          .where(eq(users.id, realUserId))
          .limit(1);

        const activeOrgId = authSession.session?.activeOrganizationId ?? undefined;
        const whereClause = activeOrgId
          ? and(
              eq(orgMemberPolicies.userId, realUserId),
              eq(orgMemberPolicies.organizationId, activeOrgId),
              eq(orgMemberPolicies.status, 'active')
            )
          : and(eq(orgMemberPolicies.userId, realUserId), eq(orgMemberPolicies.status, 'active'));
        const [membership] = await options.adminDb
          .select()
          .from(orgMemberPolicies)
          .where(whereClause)
          .orderBy(asc(orgMemberPolicies.createdAt), asc(orgMemberPolicies.id))
          .limit(1);

        if (!membership) {
          return c.json({
            authenticated: true,
            hasOrganization: false,
            devMode: false,
            user: userRow ?? { id: realUserId, email: authSession.user?.email ?? '', name: '' },
            organization: null,
            actorRole: null,
            canOverrideWarranty: false,
          });
        }

        const [[orgRow], [roleRow], permRows] = await Promise.all([
          options.adminDb
            .select()
            .from(organizations)
            .where(eq(organizations.id, membership.organizationId))
            .limit(1),
          options.adminDb
            .select({ name: roles.name, isSystemTemplate: roles.isSystemTemplate })
            .from(roles)
            .where(eq(roles.id, membership.roleId))
            .limit(1),
          options.adminDb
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

        return c.json({
          authenticated: true,
          hasOrganization: Boolean(orgRow),
          devMode: false,
          user: userRow ?? { id: realUserId, email: authSession.user?.email ?? '', name: '' },
          organization: orgRow
            ? {
                id: orgRow.id,
                name: orgRow.name,
                slug: orgRow.slug,
                legalName: orgRow.legalName ?? '',
                ntn: orgRow.ntn ?? '',
                stn: orgRow.stn ?? '',
                address: orgRow.address ?? '',
                phone: orgRow.phone ?? '',
                baseCurrency: orgRow.baseCurrency,
                fiscalMode: orgRow.fiscalMode,
                fbrPosId: orgRow.fbrPosId ?? '',
                businessUnitLabel: orgRow.businessUnitLabel,
              }
            : null,
          actorRole: caps.actorRole,
          canOverrideWarranty: caps.canOverrideWarranty,
        });
      }

      if (options.devFallbackSession) {
        const [[orgRow], [userRow]] = await Promise.all([
          options.adminDb
            .select()
            .from(organizations)
            .where(eq(organizations.id, options.devFallbackSession.organizationId))
            .limit(1),
          options.adminDb
            .select({ id: users.id, email: users.email, name: users.name })
            .from(users)
            .where(eq(users.id, options.devFallbackSession.actorId))
            .limit(1),
        ]);

        return c.json({
          authenticated: true,
          hasOrganization: Boolean(orgRow),
          devMode: true,
          user: userRow ?? { id: options.devFallbackSession.actorId, email: 'demo@tallymatic.local', name: 'Demo Owner' },
          organization: orgRow
            ? {
                id: orgRow.id,
                name: orgRow.name,
                slug: orgRow.slug,
                legalName: orgRow.legalName ?? '',
                ntn: orgRow.ntn ?? '',
                stn: orgRow.stn ?? '',
                address: orgRow.address ?? '',
                phone: orgRow.phone ?? '',
                baseCurrency: orgRow.baseCurrency,
                fiscalMode: orgRow.fiscalMode,
                fbrPosId: orgRow.fbrPosId ?? '',
                businessUnitLabel: orgRow.businessUnitLabel,
              }
            : null,
          actorRole: options.devFallbackSession.actorRole,
          canOverrideWarranty: options.devFallbackSession.canOverrideWarranty,
        });
      }

      throw new UnauthorizedError('Sign in to access Tallymatic');
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/onboarding/organization',
      tags: ['Session'],
      request: { body: { content: { 'application/json': { schema: onboardOrganizationSchema } } } },
      responses: {
        201: { description: 'Bootstrapped organization and linked owner' },
        401: { description: 'Unauthenticated' },
      },
    }),
    async (c) => {
      const authSession = options.auth ? await options.auth.getSession(c.req.raw.headers) : null;
      const userId = authSession?.user?.id;

      if (!userId) {
        throw new UnauthorizedError('Sign in before creating an organization');
      }

      const body = c.req.valid('json');
      const provisioned = await onboardUserOrganization(options.adminDb, {
        ...body,
        userId,
        sessionId: authSession?.session?.id,
      });

      return c.json({ ok: true, ...provisioned }, 201);
    }
  );

  return router;
}
