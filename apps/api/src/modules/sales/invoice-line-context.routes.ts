import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { requirePermission, type ApiEnv } from '../../infra/tenant-context.js';
import { getInvoiceLineContext } from './invoice-line-context.query.js';

const querySchema = z.object({ productId: z.string().uuid(), customerId: z.string().uuid().optional() });

export function createInvoiceLineContextRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/sales/line-context', requirePermission('sales_invoices', 'add'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/line-context',
      tags: ['Sales & Tranches'],
      request: { query: querySchema },
      responses: { 200: { description: 'Last rate sold to the customer and stock per location for a product' } },
    }),
    async (c) => {
      const q = c.req.valid('query');

      return c.json(await getInvoiceLineContext(db, c.get('organizationId'), q.productId, q.customerId ?? null));
    }
  );

  return router;
}
