import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { createGoodsReceiptSchema, documentDraftPostingSchema, voidDocumentSchema } from '@tezaccount/shared';
import { requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { buildPdfHeaders } from '../pdf/pdf-core.helper.js';
import { goodsReceiptPdf, supplierBillReceiptPdf } from './goods-receipt-pdf.js';
import { getGoodsReceipts } from './goods-receipt.query.js';
import { createGoodsReceipt } from './goods-receipt.service.js';
import { voidGoodsReceipt } from './goods-receipt-void.service.js';

const tags = ['Purchases & Payables'];
const params = z.object({ id: z.string().uuid() });

export function createGoodsReceiptRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/purchases/orders/:id/goods-receipts', requirePermission('purchase_orders', 'view'), requirePermission('grn', 'view'));
  router.get('/api/purchases/goods-receipts/:id/pdf', requirePermission('purchase_orders', 'view'), requirePermission('grn', 'view'), requirePermission('grn', 'print'));
  router.get('/api/purchases/bills/:id/goods-receipt/pdf', requirePermission('supplier_bills', 'view'), requirePermission('grn', 'view'), requirePermission('grn', 'print'));
  router.post('/api/purchases/goods-receipts', requirePermission('purchase_orders', 'view'), requirePermission('grn', 'add'));
  router.post('/api/purchases/goods-receipts/:id/void', requireRoles('owner', 'manager'), requirePermission('grn', 'void'));

  router.openapi(createRoute({
    method: 'get', path: '/api/purchases/orders/{id}/goods-receipts', tags, request: { params },
    responses: { 200: { description: 'Goods Receipt Notes and unbilled quantities for this Purchase Order' } },
  }), async c => {
    const notes = await getGoodsReceipts(db, c.var, c.req.valid('param').id);

    return c.json({ notes });
  });

  router.openapi(createRoute({
    method: 'get', path: '/api/purchases/goods-receipts/{id}/pdf', tags, request: { params },
    responses: { 200: { description: 'Printable Goods Receipt Note with Stock Lots and serials' } },
  }), async c => {
    const { bytes, number } = await goodsReceiptPdf(db, c.var.organizationId, c.req.valid('param').id);

    return new Response(new Uint8Array(bytes), { headers: buildPdfHeaders(number, false) });
  });

  router.openapi(createRoute({
    method: 'get', path: '/api/purchases/bills/{id}/goods-receipt/pdf', tags, request: { params },
    responses: { 200: { description: 'Goods Receipt Note for stock billed on this Supplier Bill' } },
  }), async c => {
    const { bytes, number } = await supplierBillReceiptPdf(db, c.var.organizationId, c.req.valid('param').id);

    return new Response(new Uint8Array(bytes), { headers: buildPdfHeaders(number, false) });
  });

  router.openapi(createRoute({
    method: 'post', path: '/api/purchases/goods-receipts', tags,
    request: { body: { content: { 'application/json': { schema: createGoodsReceiptSchema.and(documentDraftPostingSchema) } } } },
    responses: { 201: { description: 'Stock received and accrued against a Purchase Order' } },
  }), async c => {
    const result = await createGoodsReceipt(db, {
      ...c.req.valid('json'), organizationId: c.var.organizationId, actorId: c.var.actorId, idempotencyKey: c.req.header('Idempotency-Key'),
    });

    return c.json({ ok: true, ...result }, 201);
  });

  router.openapi(createRoute({
    method: 'post', path: '/api/purchases/goods-receipts/{id}/void', tags,
    request: { params, body: { content: { 'application/json': { schema: voidDocumentSchema } } } },
    responses: { 200: { description: 'Stock and accrual reversed' } },
  }), async c => {
    const result = await voidGoodsReceipt(db, {
      ...c.req.valid('json'), receiptId: c.req.valid('param').id,
      organizationId: c.var.organizationId, actorId: c.var.actorId, idempotencyKey: c.req.header('Idempotency-Key'),
    });

    return c.json({ ok: true, ...result });
  });

  return router;
}
