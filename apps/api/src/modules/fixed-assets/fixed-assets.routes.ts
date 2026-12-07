import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { createFixedAssetSchema, disposeFixedAssetSchema, runDepreciationSchema } from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { disposeFixedAsset } from './disposal.service.js';
import { registerFixedAsset, runMonthlyDepreciation } from './fixed-asset.service.js';
import { getFixedAssetsOverview } from './fixed-assets.query.js';

const idParam = z.object({ id: z.string().uuid() });

export function createFixedAssetsRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/fixed-assets', requireRoles('owner', 'manager'));
  router.post('/api/fixed-assets/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/fixed-assets/overview',
      tags: ['Fixed Assets'],
      responses: { 200: { description: 'Fixed assets register, NBV summary, and depreciation history' } },
    }),
    async (c) =>
      c.json(
        await getFixedAssetsOverview(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fixed-assets',
      tags: ['Fixed Assets'],
      request: { body: { content: { 'application/json': { schema: createFixedAssetSchema } } } },
      responses: { 201: { description: 'Registered fixed asset with optional capitalization journal' } },
    }),
    async (c) => {
      const res = await registerFixedAsset(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fixed-assets/depreciation/run',
      tags: ['Fixed Assets'],
      request: { body: { content: { 'application/json': { schema: runDepreciationSchema } } } },
      responses: { 201: { description: 'Posted monthly SLM/WDV depreciation run (DEP)' } },
    }),
    async (c) => {
      const res = await runMonthlyDepreciation(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fixed-assets/{id}/dispose',
      tags: ['Fixed Assets'],
      request: { params: idParam, body: { content: { 'application/json': { schema: disposeFixedAssetSchema } } } },
      responses: { 200: { description: 'Disposed fixed asset with gain/loss journal' } },
    }),
    async (c) => {
      const res = await disposeFixedAsset(db, {
        ...c.req.valid('json'),
        fixedAssetId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  return router;
}
