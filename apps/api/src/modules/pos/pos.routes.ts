import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { posCheckoutSchema } from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { runPosCheckout } from './pos-checkout.service.js';

export function createPosRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/pos/*', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/pos/checkout',
      tags: ['POS Counter'],
      request: { body: { content: { 'application/json': { schema: posCheckoutSchema } } } },
      responses: { 201: { description: 'Atomic POS sale (SI + immediate SR) with thermal receipt payload' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const res = await runPosCheckout(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  return router;
}
