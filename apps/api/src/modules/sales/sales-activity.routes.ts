import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import type { ApiEnv } from '../../infra/tenant-context.js';
import {
  getCustomerStatement,
  listSalesReceiptsRegister,
} from './sales-receipts-and-statement.query.js';

const customerIdParam = z.object({ id: z.string().uuid() });
const stmtQuerySchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export function createSalesActivityRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/receipts',
      tags: ['Sales & Tranches'],
      responses: { 200: { description: 'Dedicated sales receipts register' } },
    }),
    async (c) => c.json(await listSalesReceiptsRegister(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/customers/{id}/statement',
      tags: ['Sales & Tranches'],
      request: { params: customerIdParam, query: stmtQuerySchema },
      responses: { 200: { description: 'Running-balance customer statement (SI, SC, SR)' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { fromDate, toDate } = c.req.valid('query');

      return c.json(await getCustomerStatement(db, c.get('organizationId'), id, { fromDate, toDate }));
    }
  );

  return router;
}
