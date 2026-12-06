import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { postFxRevaluationSchema, upsertExchangeRateSchema } from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { getFxOverview } from './fx.query.js';
import { postFxRevaluation, upsertExchangeRate } from './fx.service.js';

export function createFxRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/fx/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/fx/overview',
      tags: ['Multi-Currency & FX'],
      responses: { 200: { description: '148 currencies, spot exchange rates, and FX revaluations' } },
    }),
    async (c) => c.json(await getFxOverview(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fx/rates',
      tags: ['Multi-Currency & FX'],
      request: { body: { content: { 'application/json': { schema: upsertExchangeRateSchema } } } },
      responses: { 201: { description: 'Upserted spot exchange rate' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const res = await upsertExchangeRate(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fx/revalue',
      tags: ['Multi-Currency & FX'],
      request: { body: { content: { 'application/json': { schema: postFxRevaluationSchema } } } },
      responses: { 201: { description: 'Posted period-end FX revaluation journal (FXR)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { revaluation, replayed } = await postFxRevaluation(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, revaluation, replayed }, 201);
    }
  );

  return router;
}
