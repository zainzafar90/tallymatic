import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { isoDateSchema } from '@tezaccount/shared';
import { assertActorPermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { queryShopifyOrders } from './shopify-orders.query.js';

const query = z.object({
  q: z.string().trim().max(64).optional(),
  status: z.string().trim().min(1).max(24).optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}).refine(input => !input.fromDate || !input.toDate || input.fromDate <= input.toDate);

export function createShopifyOrderRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();
  const path = '/api/platform/shopify-orders';

  router.get(path, requireRoles('owner', 'manager'));
  router.openapi(
    createRoute({
      method: 'get', path, tags: ['Platform & SaaS'], request: { query },
      responses: { 200: { description: 'Locally recorded Shopify Sales Orders and totals by status and currency' } },
    }),
    async c => {
      for (const resource of ['shopify_sync', 'sales_orders']) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), resource, 'view');
      }

      c.header('Cache-Control', 'no-store');

      return c.json(await queryShopifyOrders(db, c.get('organizationId'), c.req.valid('query')));
    }
  );

  return router;
}
