import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  allocateReceiptAdvanceSchema,
  offsetSalesCreditSchema,
  recordTranchePaymentSchema,
  documentDraftPostingSchema,
} from '@tezaccount/shared';
import { requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { offsetSalesCreditNote } from './credit-offset.service.js';
import { allocateReceiptAdvance } from './receipt-advance-allocate.service.js';
import { recordTranchePayment } from './tranche-payment.service.js';

const idParam = z.object({ id: z.string().uuid() });

export function createTranchesRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/sales/tranches', requireRoles('owner', 'manager', 'clerk'), requirePermission('tranche_receipts', 'add'));
  router.post('/api/sales/receipts/:id/allocate', requireRoles('owner', 'manager', 'clerk'), requirePermission('tranche_receipts', 'add'));
  router.post('/api/sales/credits/:id/offset', requireRoles('owner', 'manager', 'clerk'), requirePermission('sales_credits', 'modify'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/tranches',
      tags: ['Sales & Tranches'],
      request: { body: { content: { 'application/json': { schema: recordTranchePaymentSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Recorded receipt and posted division allocations' } },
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

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/receipts/{id}/allocate',
      tags: ['Sales & Tranches'],
      request: {
        params: idParam,
        body: { content: { 'application/json': { schema: allocateReceiptAdvanceSchema } } },
      },
      responses: { 201: { description: 'Applied unallocated receipt advance to open invoices' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await allocateReceiptAdvance(db, {
        ...body,
        receiptId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/credits/{id}/offset',
      tags: ['Sales & Tranches'],
      request: {
        params: idParam,
        body: { content: { 'application/json': { schema: offsetSalesCreditSchema } } },
      },
      responses: { 201: { description: 'Applied remaining credit note balance to an open invoice' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await offsetSalesCreditNote(db, {
        ...body,
        creditId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  return router;
}
