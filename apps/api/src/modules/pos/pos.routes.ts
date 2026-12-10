import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { posCheckoutSchema } from '@tezaccount/shared';
import { assertPermissionOrRole, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { runPosCheckout } from './pos-checkout.service.js';

export function createPosRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/pos/*', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/pos/checkout',
      tags: ['POS Counter'],
      request: { body: { content: { 'application/json': { schema: posCheckoutSchema } } } },
      responses: { 201: { description: 'Atomic POS sale (paid SI+SR or credit SI with optional partial SR) with thermal receipt payload' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      if (body.saleType === 'credit' && body.overrideCreditLimit) {
        assertPermissionOrRole(
          c.get('permissions'),
          c.get('isOrgAdmin'),
          c.get('actorRole'),
          'credit_limit_override',
          'approve',
          'owner',
          'manager'
        );
      }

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
