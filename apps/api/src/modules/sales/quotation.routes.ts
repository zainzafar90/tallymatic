import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { approveQuotationSchema, isoDateSchema, updateQuotationSchema, validListRanges } from '@tezaccount/shared';
import { assertActorPermission, assertPermissionOrRole, requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { getOrRenderCachedPdf, hashPdfCacheKey } from '../pdf/pdf-cache.helper.js';
import { buildPdfHeaders } from '../pdf/pdf-core.helper.js';
import { renderSalesQuotationPdf, type QuotationPdfTemplate } from '../pdf/quotation-pdf.renderer.js';
import { approveQuotationToInvoice } from './quotation-approve.service.js';
import { getSalesQuotationDetail } from './quotation-detail.query.js';
import { transitionSalesQuotationStatus, updateSalesQuotation } from './quotation-edit.service.js';
import { listSalesQuotations } from './quotation-list.query.js';

const docIdParam = z.object({ id: z.string().uuid() });
const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
  q: z.string().max(120).optional(),
  customerId: z.string().uuid().optional(),
  customerIds: z
    .string()
    .max(1900)
    .refine((val) => val.split(',').every((s) => z.string().uuid().safeParse(s.trim()).success))
    .optional(),
  status: z.enum(['all', 'pending_approval', 'awaiting_acceptance', 'accepted', 'review_rejected', 'customer_declined', 'in_progress', 'ordered', 'invoiced', 'rejected']).optional(),
  dateFrom: isoDateSchema.optional(),
  dateTo: isoDateSchema.optional(),
  mobile: z.string().trim().max(40).optional(),
  docNo: z.string().trim().max(120).optional(),
  numberFrom: z.string().trim().min(1).max(80).optional(),
  numberTo: z.string().trim().min(1).max(80).optional(),
  minAmount: z.string().optional(),
  maxAmount: z.string().optional(),
  sortBy: z.enum(['date', 'number', 'reference', 'customer', 'qty', 'total', 'status']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
}).refine(validListRanges);

const quotePdfQuery = z.object({
  template: z.enum(['a4', 'a4_en', 'mini', 'mini80mm', 'urdu']).default('a4'),
  download: z.enum(['0', '1', 'true', 'false']).optional(),
});

function normalizeQuotePdfTemplate(raw: z.infer<typeof quotePdfQuery>['template']): QuotationPdfTemplate {
  if (raw === 'mini' || raw === 'mini80mm') {
    return 'mini80mm';
  }

  return raw === 'urdu' ? 'urdu' : 'a4';
}

export function createQuotationRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.patch('/api/sales/quotes/*', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/sales/quotes/*', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/quotes',
      tags: ['Sales & Tranches'],
      request: { query: listQuerySchema },
      responses: { 200: { description: 'Paginated sales quotations register' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_quotations', 'view');
      const query = c.req.valid('query');
      const customerIds = query.customerIds?.split(',').map((s) => s.trim());

      return c.json(await listSalesQuotations(db, c.get('organizationId'), { ...query, customerIds }));
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/quotes/{id}',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam },
      responses: { 200: { description: 'Sales quotation detail with customer credit & line items' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_quotations', 'view');

      return c.json(await getSalesQuotationDetail(db, c.get('organizationId'), c.req.valid('param').id, { actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') }));
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/sales/quotes/{id}/pdf',
      tags: ['Documents & PDF'],
      request: { params: docIdParam, query: quotePdfQuery },
      responses: { 200: { description: 'Backend vector PDF for Sales Quotation' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_quotations', 'print');
      const { id } = c.req.valid('param');
      const { template, download } = c.req.valid('query');
      const tpl = normalizeQuotePdfTemplate(template);
      const detail = await getSalesQuotationDetail(db, c.get('organizationId'), id, { actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') });
      const key = hashPdfCacheKey('sq', c.get('organizationId'), { tpl, version: detail.quotation.version, detail });
      const bytes = await getOrRenderCachedPdf(key, () => renderSalesQuotationPdf(detail, tpl));
      const isDownload = download === '1' || download === 'true';

      return new Response(new Uint8Array(bytes), { status: 200, headers: buildPdfHeaders(detail.quotation.docNumber, isDownload) });
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/sales/quotes/{id}',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam, body: { content: { 'application/json': { schema: updateQuotationSchema } } } },
      responses: { 200: { description: 'Updated in-progress quotation' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_quotations', 'modify');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await updateSalesQuotation(db, { ...body, organizationId: c.get('organizationId'), quoteId: id, actorId: c.get('actorId') });

      return c.json({ ok: true, ...data });
    }
  );

  router.post('/api/sales/quotes/:id/approve', requirePermission('sales_quotations', 'approve'));
  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/quotes/{id}/approve',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam, body: { content: { 'application/json': { schema: approveQuotationSchema } } } },
      responses: { 201: { description: 'Approved quotation directly to posted sales invoice' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_invoices', 'add');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');

      if (body.overrideCreditLimit) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'credit_limit_override', 'approve', 'owner', 'manager');
      }

      if (body.inlineReceipt) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'tranche_receipts', 'add');
      }

      const data = await approveQuotationToInvoice(db, {
        ...body,
        organizationId: c.get('organizationId'),
        quoteId: id,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/quotes/{id}/reject',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam },
      responses: { 200: { description: 'Rejected quotation' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_quotations', 'modify');
      const data = await transitionSalesQuotationStatus(db, {
        organizationId: c.get('organizationId'),
        quoteId: c.req.valid('param').id,
        action: 'reject',
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/sales/quotes/{id}/reopen',
      tags: ['Sales & Tranches'],
      request: { params: docIdParam },
      responses: { 200: { description: 'Reopened rejected quotation' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'sales_quotations', 'modify');
      const data = await transitionSalesQuotationStatus(db, {
        organizationId: c.get('organizationId'),
        quoteId: c.req.valid('param').id,
        action: 'reopen',
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  return router;
}
