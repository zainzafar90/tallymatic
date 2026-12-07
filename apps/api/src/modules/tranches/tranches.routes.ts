import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { recordTranchePaymentSchema } from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { recordTranchePayment } from './tranche-payment.service.js';

export function createTranchesRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/sales/tranches', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/tranches',
      tags: ['Sales & Tranches'],
      request: {
        body: { content: { 'application/json': { schema: recordTranchePaymentSchema } } },
      },
      responses: {
        201: { description: 'Recorded tranche receipt and posted per-division ledger allocations' },
        400: { description: 'Validation error' },
        409: { description: 'Illegal state transition or idempotency conflict' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { receipt, voucherNo, replayed } = await recordTranchePayment(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, voucherNo, receiptId: receipt.id, replayed }, 201);
    }
  );

  return router;
}
