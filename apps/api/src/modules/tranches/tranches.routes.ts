import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { recordTranchePaymentSchema } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { recordTranchePayment } from './tranche-payment.service.js';

export function createTranchesRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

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
      },
    }),
    async (c) => {
      try {
        const body = c.req.valid('json');
        const { receipt, voucherNo } = await recordTranchePayment(db, {
          ...body,
          organizationId: c.get('organizationId'),
        });
        return c.json({ ok: true, voucherNo, receiptId: receipt.id }, 201);
      } catch (err) {
        return c.json({ ok: false, error: err instanceof Error ? err.message : 'Failed to record tranche' }, 400);
      }
    }
  );

  return router;
}
