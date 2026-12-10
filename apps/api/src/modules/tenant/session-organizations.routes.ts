import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { and, asc, eq } from 'drizzle-orm';
import {
  auditLogs,
  authSessions,
  orgMemberPolicies,
  organizations,
  roles,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { switchActiveOrganizationSchema } from '@tezaccount/shared';
import type { TezAccountAuth } from '../../infra/auth.js';
import { ForbiddenError, UnauthorizedError } from '../../infra/errors.js';
import type { ApiEnv, AuthenticatedContext } from '../../infra/tenant-context.js';
import { resolveActiveMembershipTx } from './session-membership.helper.js';

export interface SessionOrgRoutesOptions {
  auth: TezAccountAuth | null;
  adminDb: TezAccountDb;
  db: TezAccountDb;
  devFallbackSession?: AuthenticatedContext;
}

export function createSessionOrganizationRoutes(options: SessionOrgRoutesOptions) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/session/organizations',
      tags: ['Session'],
      responses: {
        200: { description: 'Organizations accessible to the current user' },
        401: { description: 'Unauthenticated' },
      },
    }),
    async (c) => {
      const authSession = options.auth ? await options.auth.getSession(c.req.raw.headers) : null;
      const userId = authSession?.user?.id;

      if (userId) {
        const activeResolved = await resolveActiveMembershipTx(
          options.adminDb,
          userId,
          authSession?.session?.activeOrganizationId,
          authSession?.session?.id
        );
        const activeOrgId = activeResolved?.membership.organizationId ?? null;
        const rows = await options.adminDb
          .select({
            id: organizations.id,
            name: organizations.name,
            slug: organizations.slug,
            baseCurrency: organizations.baseCurrency,
            isOrgAdmin: orgMemberPolicies.isOrgAdmin,
            roleName: roles.name,
          })
          .from(orgMemberPolicies)
          .innerJoin(organizations, eq(organizations.id, orgMemberPolicies.organizationId))
          .leftJoin(roles, eq(roles.id, orgMemberPolicies.roleId))
          .where(and(eq(orgMemberPolicies.userId, userId), eq(orgMemberPolicies.status, 'active')))
          .orderBy(asc(orgMemberPolicies.createdAt), asc(organizations.name));

        return c.json({
          organizations: rows.map((row) => ({
            id: row.id,
            name: row.name,
            slug: row.slug,
            baseCurrency: row.baseCurrency,
            roleName: row.roleName ?? 'Member',
            isOrgAdmin: row.isOrgAdmin,
            isActive: row.id === activeOrgId,
          })),
        });
      }

      if (options.devFallbackSession) {
        const [orgRow] = await options.adminDb
          .select()
          .from(organizations)
          .where(eq(organizations.id, options.devFallbackSession.organizationId))
          .limit(1);

        return c.json({
          organizations: orgRow
            ? [
                {
                  id: orgRow.id,
                  name: orgRow.name,
                  slug: orgRow.slug,
                  baseCurrency: orgRow.baseCurrency,
                  roleName: 'Organization Owner',
                  isOrgAdmin: true,
                  isActive: true,
                },
              ]
            : [],
        });
      }

      throw new UnauthorizedError('Sign in to list accessible organizations');
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/session/active-organization',
      tags: ['Session'],
      request: { body: { content: { 'application/json': { schema: switchActiveOrganizationSchema } } } },
      responses: {
        200: { description: 'Updated active organization on current session' },
        401: { description: 'Unauthenticated' },
        403: { description: 'User does not hold an active membership in target organization' },
      },
    }),
    async (c) => {
      const authSession = options.auth ? await options.auth.getSession(c.req.raw.headers) : null;
      const userId = authSession?.user?.id;
      const sessionId = authSession?.session?.id;

      if (!userId || !sessionId) {
        throw new UnauthorizedError('Authenticated session is required to switch organization');
      }

      const body = c.req.valid('json');
      const [membership] = await options.adminDb
        .select({ id: orgMemberPolicies.id })
        .from(orgMemberPolicies)
        .where(
          and(
            eq(orgMemberPolicies.userId, userId),
            eq(orgMemberPolicies.organizationId, body.organizationId),
            eq(orgMemberPolicies.status, 'active')
          )
        )
        .limit(1);

      if (!membership) {
        throw new ForbiddenError('You do not have an active membership in this organization');
      }

      await options.adminDb
        .update(authSessions)
        .set({ activeOrganizationId: body.organizationId, updatedAt: new Date() })
        .where(and(eq(authSessions.id, sessionId), eq(authSessions.userId, userId)));

      await withTenantTx(options.db, body.organizationId, async (tx) => {
        await tx.insert(auditLogs).values({
          organizationId: body.organizationId,
          actorId: userId,
          eventType: 'switch_organization',
          entityType: 'organization',
          entityId: body.organizationId,
          diffJson: { sessionId },
        });
      });

      return c.json({ ok: true, organizationId: body.organizationId });
    }
  );

  return router;
}
