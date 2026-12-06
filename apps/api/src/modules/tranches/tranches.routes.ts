import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { InvalidTransitionError } from '@tallymatic/accounting-core';
import type { TallymaticDb } from '@tallymatic/db';
import { recordTranchePaymentSchema } from '@tallymatic/shared';
import { StateConflictError } from '../../infra/idempotency.js';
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
        409: { description: 'Illegal state transition or concurrent update conflict' },
      },
    }),
    async (c) => {
      try {
        const body = c.req.valid('json');
        const { receipt, voucherNo, replayed } = await recordTranchePayment(db, {
          ...body,
          organizationId: c.get('organizationId'),
          idempotencyKey: c.req.header('Idempotency-Key'),
        });
        return c.json({ ok: true, voucherNo, receiptId: receipt.id, replayed }, 201);
      } catch (err) {
        const isConflict = err instanceof StateConflictError || err instanceof InvalidTransitionError;
        return c.json(
          { ok: false, error: err instanceof Error ? err.message : 'Failed to record tranche' },
          isConflict ? 409 : 400
        );
      }
    }
  );

  return router;
}
