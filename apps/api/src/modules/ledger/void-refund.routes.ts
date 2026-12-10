import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { refundSalesReceiptSchema, voidDocumentSchema } from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { voidSupplierBill, voidSupplierPayment } from '../purchases/purchase-void.service.js';
import { refundSalesReceipt } from '../sales/sales-receipt-refund.service.js';
import { voidSalesInvoice, voidSalesReceipt } from '../sales/sales-void-refund.service.js';

const idParam = z.object({ id: z.string().uuid() });

export function createVoidRefundRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/sales/invoices/:id/void', requireRoles('owner', 'manager'));
  router.post('/api/sales/receipts/:id/void', requireRoles('owner', 'manager'));
  router.post('/api/sales/receipts/:id/refund', requireRoles('owner', 'manager'));
  router.post('/api/purchases/bills/:id/void', requireRoles('owner', 'manager'));
  router.post('/api/purchases/payments/:id/void', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/invoices/{id}/void',
      tags: ['Sales & Tranches'],
      request: { params: idParam, body: { content: { 'application/json': { schema: voidDocumentSchema } } } },
      responses: { 200: { description: 'Voided sales invoice, restored FIFO layers, posted reversing JN' } },
    }),
    async (c) => {
      const data = await voidSalesInvoice(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        invoiceId: c.req.valid('param').id,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/receipts/{id}/void',
      tags: ['Sales & Tranches'],
      request: { params: idParam, body: { content: { 'application/json': { schema: voidDocumentSchema } } } },
      responses: { 200: { description: 'Voided customer receipt, restored invoice balances, posted reversing JN' } },
    }),
    async (c) => {
      const data = await voidSalesReceipt(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        receiptId: c.req.valid('param').id,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/receipts/{id}/refund',
      tags: ['Sales & Tranches'],
      request: { params: idParam, body: { content: { 'application/json': { schema: refundSalesReceiptSchema } } } },
      responses: { 201: { description: 'Posted Customer Receipt Refund (RSR) against 230201 credit balance' } },
    }),
    async (c) => {
      const data = await refundSalesReceipt(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        receiptId: c.req.valid('param').id,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/purchases/bills/{id}/void',
      tags: ['Purchases & Payables'],
      request: { params: idParam, body: { content: { 'application/json': { schema: voidDocumentSchema } } } },
      responses: { 200: { description: 'Voided supplier bill, cleared unconsumed lots, posted reversing JN' } },
    }),
    async (c) => {
      const perms = c.get('permissions');
      const canDeleteLinkedAssets = Boolean(c.get('isOrgAdmin')) || perms === undefined || Boolean(perms.asset_register?.includes('delete'));
      const data = await voidSupplierBill(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        billId: c.req.valid('param').id,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
        canDeleteLinkedAssets,
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/purchases/payments/{id}/void',
      tags: ['Purchases & Payables'],
      request: { params: idParam, body: { content: { 'application/json': { schema: voidDocumentSchema } } } },
      responses: { 200: { description: 'Voided supplier payment, restored bill payables, posted reversing JN' } },
    }),
    async (c) => {
      const data = await voidSupplierPayment(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        paymentId: c.req.valid('param').id,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  return router;
}
