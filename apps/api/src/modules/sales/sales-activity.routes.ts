import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { isoDateSchema, previewSalesInvoiceSchema, receiptRowsSchema, voidDocumentSchema } from '@tezaccount/shared';
import { postReceiptRows } from './receipt-rows.service.js';
import { parseListPageQuery } from '../../infra/pagination.helper.js';
import { hasActorPermission, requireAnyPermission, requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { previewSalesInvoice } from './sales-invoice-preview.service.js';
import { voidSalesDispatch } from './sales-dispatch-void.service.js';
import {
  getCustomerStatement,
  listSalesReceiptsRegister,
} from './sales-receipts-and-statement.query.js';
import { listSalesCustomersRegister } from '../masters/party-directory.query.js';

const customerIdParam = z.object({ id: z.string().uuid() });
const stmtQuerySchema = z.object({
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  detailed: z.enum(['0', '1', 'true', 'false']).optional(),
}).refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
  message: 'fromDate must be on or before toDate',
});

export function createSalesActivityRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/sales/tranches/batch', requireRoles('owner', 'manager', 'clerk'), requirePermission('tranche_receipts', 'add'));
  router.openapi(createRoute({
    method: 'post', path: '/api/sales/tranches/batch', tags: ['Sales & Tranches'],
    request: { body: { content: { 'application/json': { schema: receiptRowsSchema } } } },
    responses: { 201: { description: 'Post all Customer Receipt rows atomically' } },
  }), async c => {
    const { organizationId, actorId } = c.var;

    return c.json(await postReceiptRows(db, {
      ...c.req.valid('json'), organizationId, actorId, idempotencyKey: c.req.header('Idempotency-Key'),
    }), 201);
  });

  router.post('/api/sales/orders/:orderId/dispatch/:noteId/void', requireRoles('owner', 'manager'), requirePermission('gdn', 'void'));
  router.openapi(createRoute({
    method: 'post', path: '/api/sales/orders/{orderId}/dispatch/{noteId}/void', tags: ['Sales & Tranches'],
    request: {
      params: z.object({ orderId: z.string().uuid(), noteId: z.string().uuid() }),
      body: { content: { 'application/json': { schema: voidDocumentSchema } } },
    },
    responses: { 200: { description: 'Void one uninvoiced Goods Dispatch Note and restore stock' } },
  }), async c => {
    const { organizationId, actorId } = c.var;

    return c.json(await voidSalesDispatch(db, {
      ...c.req.valid('json'), ...c.req.valid('param'), organizationId, actorId, idempotencyKey: c.req.header('Idempotency-Key'),
    }));
  });

  router.get('/api/sales/receipts', requirePermission('tranche_receipts', 'view'));
  router.get('/api/sales/customers', requirePermission('customers', 'view'));
  router.get('/api/sales/customers/:id/statement', requireAnyPermission(['sales_invoices', 'tranche_receipts', 'combined_statements'], 'view'));
  router.post('/api/sales/invoices/preview', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/invoices/preview',
      tags: ['Sales & Tranches'],
      request: { body: { content: { 'application/json': { schema: previewSalesInvoiceSchema } } } },
      responses: { 200: { description: 'Dry-run authoritative invoice totals, price lists, tax, divisions, and credit-limit check' } },
    }),
    async (c) => c.json(await previewSalesInvoice(db, c.get('organizationId'), c.req.valid('json'), c.var))
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/receipts',
      tags: ['Sales & Tranches'],
      responses: { 200: { description: 'Dedicated sales receipts register' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(await listSalesReceiptsRegister(db, c.get('organizationId'), page.isActive ? page : undefined));
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/customers',
      tags: ['Sales & Tranches'],
      responses: { 200: { description: 'Paginated sales customers register with open balances' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(await listSalesCustomersRegister(db, c.get('organizationId'), page.isActive ? page : undefined));
    }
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
      const { fromDate, toDate, detailed } = c.req.valid('query');
      const isDetailed = detailed === '1' || detailed === 'true';

      const actor = { isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') };
      const includeReturns = hasActorPermission(actor, 'sales_invoices', 'view') &&
        (hasActorPermission(actor, 'sales_credits', 'add') || hasActorPermission(actor, 'customer_claims', 'add'));

      return c.json(await getCustomerStatement(db, c.get('organizationId'), id, {
        fromDate, toDate, includeClaimItems: true, includeReturns, detailed: isDetailed,
      }));
    }
  );

  return router;
}
