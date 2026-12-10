import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { organizations, users, type TezAccountDb } from '@tezaccount/db';
import { onboardOrganizationSchema } from '@tezaccount/shared';
import type { TezAccountAuth } from '../../infra/auth.js';
import { UnauthorizedError } from '../../infra/errors.js';
import type { ApiEnv, AuthenticatedContext } from '../../infra/tenant-context.js';
import { onboardUserOrganization } from './onboarding.service.js';
import { resolveActiveMembershipTx } from './session-membership.helper.js';

export interface SessionRoutesOptions {
  auth: TezAccountAuth | null;
  adminDb: TezAccountDb;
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

        const resolvedMember = await resolveActiveMembershipTx(
          options.adminDb,
          realUserId,
          authSession.session?.activeOrganizationId,
          authSession.session?.id
        );

        if (!resolvedMember) {
          return c.json({
            authenticated: true,
            hasOrganization: false,
            devMode: false,
            user: userRow ?? { id: realUserId, email: authSession.user?.email ?? '', name: '' },
            organization: null,
            actorRole: null,
            isOrgAdmin: false,
            canOverrideWarranty: false,
            canViewCost: false,
            permissions: {},
          });
        }

        const [orgRow] = await options.adminDb
          .select()
          .from(organizations)
          .where(eq(organizations.id, resolvedMember.membership.organizationId))
          .limit(1);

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
          actorRole: resolvedMember.actorRole,
          isOrgAdmin: resolvedMember.membership.isOrgAdmin,
          canOverrideWarranty: resolvedMember.canOverrideWarranty,
          canViewCost: resolvedMember.canViewCost,
          permissions: resolvedMember.permissions,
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

        const devCanViewCost =
          !options.devFallbackSession.hideCostAndMargin &&
          (options.devFallbackSession.isOrgAdmin === true ||
            options.devFallbackSession.actorRole === 'owner' ||
            Boolean(options.devFallbackSession.permissions?.cost_visibility?.includes('view')));

        return c.json({
          authenticated: true,
          hasOrganization: Boolean(orgRow),
          devMode: true,
          user: userRow ?? { id: options.devFallbackSession.actorId, email: 'demo@tezaccount.local', name: 'Demo Owner' },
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
          isOrgAdmin: Boolean(options.devFallbackSession.isOrgAdmin ?? options.devFallbackSession.actorRole === 'owner'),
          canOverrideWarranty: options.devFallbackSession.canOverrideWarranty,
          canViewCost: devCanViewCost,
          permissions: options.devFallbackSession.permissions ?? {},
        });
      }

      throw new UnauthorizedError('Sign in to access TezAccount');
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
