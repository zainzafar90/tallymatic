import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { createCombinedInvoiceSchema, createSalesOrderSchema } from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { createCombinedInvoice } from './combined-invoice.service.js';
import { createSalesOrder, listSalesOrders, markSalesOrderFulfilled } from './sales-order.service.js';

const orderIdParam = z.object({ id: z.string().uuid() });

export function createSalesRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/sales/*', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/invoices',
      tags: ['Sales & Tranches'],
      request: {
        body: { content: { 'application/json': { schema: createCombinedInvoiceSchema } } },
      },
      responses: {
        201: { description: 'Posted combined multi-division invoice with FIFO COGS & warranty stamps' },
        400: { description: 'Validation error' },
        409: { description: 'Idempotency or state conflict' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { invoice, replayed } = await createCombinedInvoice(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, invoiceNumber: invoice.invoiceNumber, invoiceId: invoice.id, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/orders',
      tags: ['Sales & Tranches'],
      responses: { 200: { description: 'List sales orders' } },
    }),
    async (c) => {
      const data = await listSalesOrders(db, c.get('organizationId'));

      return c.json(data);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/orders',
      tags: ['Sales & Tranches'],
      request: { body: { content: { 'application/json': { schema: createSalesOrderSchema } } } },
      responses: { 201: { description: 'Created sales order' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { order, replayed } = await createSalesOrder(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, order, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/orders/{id}/fulfill',
      tags: ['Sales & Tranches'],
      request: { params: orderIdParam },
      responses: { 200: { description: 'Marked sales order fulfilled' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const order = await markSalesOrderFulfilled(db, {
        organizationId: c.get('organizationId'),
        orderId: id,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, order });
    }
  );

  return router;
}
