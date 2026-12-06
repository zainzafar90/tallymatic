import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { createCombinedInvoiceSchema } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { createCombinedInvoice } from './combined-invoice.service.js';

export function createSalesRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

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

  return router;
}
