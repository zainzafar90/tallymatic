import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { updateOrganizationProfileSchema, updateSmartSettingsSchema } from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { getOrganizationProfile, updateOrganizationProfile } from './organization-profile.service.js';
import {
  getOrgSmartSettings,
  toggleFavouriteReport,
  updateOrgSmartSettings,
} from './smart-settings.service.js';

const toggleFavBody = z.object({ reportKey: z.string().min(2).max(160) });

export function createSmartSettingsRoutes(db: TezAccountDb, adminDb: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.put('/api/settings/smart', requireRoles('owner', 'manager'));
  router.patch('/api/settings/organization', requireRoles('owner', 'manager'));
  router.post('/api/settings/smart/favourites/toggle', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/settings/organization',
      tags: ['Platform & SaaS'],
      responses: { 200: { description: 'Organization legal profile, letterhead, and FBR fiscal mode' } },
    }),
    async (c) => c.json(await getOrganizationProfile(adminDb, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/settings/organization',
      tags: ['Platform & SaaS'],
      request: { body: { required: true, content: { 'application/json': { schema: updateOrganizationProfileSchema } } } },
      responses: { 200: { description: 'Updated organization profile and FBR fiscal mode' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const data = await updateOrganizationProfile(adminDb, db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/settings/smart',
      tags: ['Platform & SaaS'],
      responses: { 200: { description: 'Organization smart feature toggles, preferences, and favourite reports' } },
    }),
    async (c) => c.json(await getOrgSmartSettings(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/api/settings/smart',
      tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: updateSmartSettingsSchema } } } },
      responses: {
        200: { description: 'Updated organization smart settings' },
        409: { description: 'The saved templates have changed since editing began' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const settings = await updateOrgSmartSettings(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
      });

      return c.json({ ok: true, settings });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/settings/smart/favourites/toggle',
      tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: toggleFavBody } } } },
      responses: { 200: { description: 'Toggled favourite report star' } },
    }),
    async (c) => {
      const { reportKey } = c.req.valid('json');
      const data = await toggleFavouriteReport(db, {
        organizationId: c.get('organizationId'),
        reportKey,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  return router;
}
