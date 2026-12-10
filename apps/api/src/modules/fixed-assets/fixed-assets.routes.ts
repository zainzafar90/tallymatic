import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { createFixedAssetSchema, disposeFixedAssetSchema, runDepreciationSchema } from '@tezaccount/shared';
import { ForbiddenError } from '../../infra/errors.js';
import { requireAnyPermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { disposeFixedAsset } from './disposal.service.js';
import { registerFixedAsset, runMonthlyDepreciation } from './fixed-asset.service.js';
import { getFixedAssetsOverview } from './fixed-assets.query.js';

const idParam = z.object({ id: z.string().uuid() });

export function createFixedAssetsRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/fixed-assets/overview', requireAnyPermission(['asset_register', 'depreciation_runs', 'asset_disposals', 'asset_reports'], 'view'));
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
          isOrgAdmin: c.get('isOrgAdmin'),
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
      const orgId = c.get('organizationId');
      const hideCost = await withTenantTx(
        db,
        orgId,
        (tx) => isCostHiddenForActorTx(tx, orgId, c.get('actorId'), c.get('actorRole'), c.get('permissions'), c.get('hideCostAndMargin')),
        { accessMode: 'read only' }
      );

      if (hideCost) {
        throw new ForbiddenError('Depreciation posting is restricted by role or member cost policy');
      }

      const res = await runMonthlyDepreciation(db, {
        ...c.req.valid('json'),
        organizationId: orgId,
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
      const orgId = c.get('organizationId');
      const hideCost = await withTenantTx(
        db,
        orgId,
        (tx) => isCostHiddenForActorTx(tx, orgId, c.get('actorId'), c.get('actorRole'), c.get('permissions'), c.get('hideCostAndMargin')),
        { accessMode: 'read only' }
      );

      if (hideCost) {
        throw new ForbiddenError('Asset disposal posting is restricted by role or member cost policy');
      }

      const res = await disposeFixedAsset(db, {
        ...c.req.valid('json'),
        fixedAssetId: c.req.valid('param').id,
        organizationId: orgId,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  return router;
}
