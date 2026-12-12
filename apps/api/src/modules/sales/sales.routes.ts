import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  batchCreateInvoicesSchema, createCombinedInvoiceSchema, createSalesCreditSchema, documentDraftPostingSchema,
  createSalesOrderSchema, createSalesPipelineDocSchema, dispatchSalesOrderSchema, isoDateSchema,
} from '@tezaccount/shared';
import { parseListPageQuery } from '../../infra/pagination.helper.js';
import { assertActorPermission, assertPermissionOrRole, requireAnyPermission, requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { createCombinedInvoice } from './combined-invoice.service.js';
import { createSalesCreditNote } from './sales-credit.service.js';
import { markSalesOrderFulfilled } from './sales-order-progress.js';
import { createSalesOrder, listSalesOrders } from './sales-order.service.js';
import { convertQuoteToSalesOrder, convertSalesOrderToInvoice, dispatchSalesOrderGdn } from './sales-pipeline-actions.service.js';
import { createSalesPipelineDoc, getSalesPipelineOverview } from './sales-pipeline.service.js';
import { batchCreateInvoices, getSalesInvoiceDetail, listSalesInvoicesRegister } from './sales-register.service.js';

const docIdParam = z.object({ id: z.string().uuid() });
const invoiceOrderBody = z.object({ dispatchId: z.string().uuid().optional(), invoiceDate: isoDateSchema, dueDate: isoDateSchema.optional(), expectedVersion: z.number().int().positive().optional() });

export function createSalesRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/sales/pipeline', requireAnyPermission(['sales_quotations', 'sales_orders', 'gdn', 'sales_invoices', 'sales_credits'], 'view'));
  router.get('/api/sales/invoices', requireAnyPermission(['sales_invoices', 'sales_credits'], 'view'));
  router.get('/api/sales/invoices/:id/detail', requireAnyPermission(['sales_invoices', 'sales_credits'], 'view'));
  router.get('/api/sales/orders', requirePermission('sales_orders', 'view'));
  router.post('/api/sales/*', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/sales/invoices', requirePermission('sales_invoices', 'add'));
  router.post('/api/sales/invoices/batch', requirePermission('sales_invoices', 'add'));
  router.post('/api/sales/orders/:id/invoice', requirePermission('sales_invoices', 'add'));
  router.post('/api/sales/orders', requirePermission('sales_orders', 'add'));
  router.post('/api/sales/credits', requirePermission('sales_credits', 'add'));

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/pipeline', tags: ['Sales & Tranches'], responses: { 200: { description: 'SQ/SO/GDN/SI pipeline overview' } } }),
    async (c) => c.json(await getSalesPipelineOverview(db, c.get('organizationId'), { isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') }))
  );

  router.openapi(
    createRoute({ method: 'post', path: '/api/sales/pipeline', tags: ['Sales & Tranches'], request: { body: { content: { 'application/json': { schema: createSalesPipelineDocSchema } } } }, responses: { 201: { description: 'Created SQ quotation or SO order with 3-way lines' } } }),
    async (c) => {
      const body = c.req.valid('json');

      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), body.docType === 'SQ' ? 'sales_quotations' : 'sales_orders', 'add');
      const data = await createSalesPipelineDoc(db, { ...body, organizationId: c.get('organizationId'), actorId: c.get('actorId'), idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({ method: 'post', path: '/api/sales/quotes/{id}/convert', tags: ['Sales & Tranches'], request: { params: docIdParam }, responses: { 201: { description: 'Converted SQ quote to SO order' } } }),
    async (c) => {
      const { id } = c.req.valid('param');
      const data = await convertQuoteToSalesOrder(db, { organizationId: c.get('organizationId'), quoteId: id, actorId: c.get('actorId'), idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/orders/{id}/dispatch',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam, body: { content: { 'application/json': { schema: dispatchSalesOrderSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Issued GDN dispatch note for sales order' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await dispatchSalesOrderGdn(db, { ...body, idempotencyKey: c.req.header('Idempotency-Key'), organizationId: c.get('organizationId'), orderId: id, actorId: c.get('actorId') });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/orders/{id}/invoice',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam, body: { content: { 'application/json': { schema: invoiceOrderBody } } } },
      responses: { 201: { description: 'Converted SO order to posted SI invoice' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await convertSalesOrderToInvoice(db, { ...body, organizationId: c.get('organizationId'), orderId: id, actorId: c.get('actorId'), idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post', path: '/api/sales/credits', tags: ['Sales & Tranches'],
      request: { body: { content: { 'application/json': { schema: createSalesCreditSchema } } } },
      responses: { 201: { description: 'Posted SC sales credit note with restock & division slice adjustment' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const perms = c.get('permissions');
      const isAdmin = c.get('isOrgAdmin');
      const role = c.get('actorRole');

      if (body.refundMode === 'cash_refund') {
        assertPermissionOrRole(perms, isAdmin, role, 'customer_refunds', 'add', 'owner', 'manager', 'clerk');
      }

      const canPostCashRefund = isAdmin || (perms !== undefined ? (perms.customer_refunds ?? []).includes('add') : ['owner', 'manager', 'clerk'].includes(role));
      const data = await createSalesCreditNote(db, { ...body, organizationId: c.get('organizationId'), actorId: c.get('actorId'), canPostCashRefund, idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/invoices', tags: ['Sales & Tranches'], responses: { 200: { description: 'Sales invoices and credit notes register' } } }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(await listSalesInvoicesRegister(db, c.get('organizationId'), page.isActive ? page : undefined, { isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') }));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/invoices/{id}/detail', tags: ['Sales & Tranches'], request: { params: docIdParam }, responses: { 200: { description: 'Printable invoice/credit detail with GL & FIFO trace' } } }),
    async (c) => {
      const { id } = c.req.valid('param');

      return c.json(await getSalesInvoiceDetail(db, c.get('organizationId'), id, { actorId: c.get('actorId'), actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') }));
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/invoices/batch',
      tags: ['Sales & Tranches'],
      request: { body: { content: { 'application/json': { schema: batchCreateInvoicesSchema } } } },
      responses: { 201: { description: 'Atomically posted batch of sales invoices' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      if (body.invoices.some((inv) => inv.overrideCreditLimit)) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'credit_limit_override', 'approve', 'owner', 'manager');
      }

      if (body.invoices.some((inv) => Boolean(inv.inlineReceipt || inv.inlineReceipts))) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'tranche_receipts', 'add');
      }

      const { organizationId, actorId, isOrgAdmin, permissions } = c.var;
      const data = await batchCreateInvoices(db, { ...body, organizationId, actorId, isOrgAdmin, permissions, idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/invoices',
      tags: ['Sales & Tranches'],
      request: { body: { content: { 'application/json': { schema: createCombinedInvoiceSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Posted combined multi-division invoice' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      if (body.overrideCreditLimit) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'credit_limit_override', 'approve', 'owner', 'manager');
      }

      if (body.inlineReceipt || body.inlineReceipts) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'tranche_receipts', 'add');
      }

      const { organizationId, actorId, isOrgAdmin, permissions } = c.var;
      const { invoice, replayed } = await createCombinedInvoice(db, { ...body, organizationId, actorId, isOrgAdmin, permissions, idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, invoiceNumber: invoice.invoiceNumber, invoiceId: invoice.id, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/orders', tags: ['Sales & Tranches'], responses: { 200: { description: 'List sales orders' } } }),
    async (c) => c.json(await listSalesOrders(db, c.get('organizationId'), c.req.query(), { isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') }))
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
      const { order, replayed } = await createSalesOrder(db, { ...body, organizationId: c.get('organizationId'), actorId: c.get('actorId'), idempotencyKey: c.req.header('Idempotency-Key') });

      return c.json({ ok: true, order, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({ method: 'post', path: '/api/sales/orders/{id}/fulfill', tags: ['Sales & Tranches'], request: { params: docIdParam }, responses: { 200: { description: 'Marked sales order fulfilled' } } }),
    async (c) => {
      const { id } = c.req.valid('param');
      const order = await markSalesOrderFulfilled(db, { idempotencyKey: c.req.header('Idempotency-Key'), organizationId: c.get('organizationId'), orderId: id, actorId: c.get('actorId') });

      return c.json({ ok: true, order });
    }
  );

  return router;
}
