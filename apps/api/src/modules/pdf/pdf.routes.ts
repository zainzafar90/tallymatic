import { eq } from 'drizzle-orm';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { customers, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { isoDateSchema } from '@tallymatic/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { assertActorPermission, assertActorRole, type ActorRole, type ApiEnv } from '../../infra/tenant-context.js';
import { getSupplierBillDetail, getSupplierPaymentDetail } from '../purchases/purchase-detail-and-statement.query.js';
import { getSupplierStatement } from '../purchases/supplier-statement.query.js';
import { getSalesInvoiceDetail } from '../sales/sales-invoice-detail.query.js';
import { getSalesReceiptDetail } from '../sales/sales-receipt-detail.query.js';
import { getCustomerStatement } from '../sales/sales-receipts-and-statement.query.js';
import { renderSalesInvoicePdf, type InvoicePdfTemplate } from './invoice-pdf.renderer.js';
import { isCostHiddenForActorTx } from './pdf-access.helper.js';
import { getOrRenderCachedPdf, pdfCacheKey } from './pdf-cache.helper.js';
import { buildPdfHeaders } from './pdf-core.helper.js';
import { renderPartyStatementPdf } from './statement-pdf.renderer.js';
import { renderSalesReceiptPdf, renderSupplierBillPdf, renderSupplierPaymentPdf, type VoucherPdfTemplate } from './voucher-pdf.renderer.js';

const idParam = z.object({ id: z.string().uuid() });
const tokenParam = z.object({ token: z.string().min(8).max(128) });
const invTemplateQuery = z.object({
  template: z.enum(['a4', 'a4_en', 'mini', 'mini80mm', 'urdu', 'delivery_note', 'journal_fifo']).default('a4'),
  download: z.enum(['0', '1', 'true', 'false']).optional(),
});
const voucherTemplateQuery = z.object({
  template: z.enum(['a4', 'mini', 'mini80mm']).default('a4'),
  download: z.enum(['0', '1', 'true', 'false']).optional(),
});
const stmtQuery = z
  .object({ fromDate: isoDateSchema.optional(), toDate: isoDateSchema.optional(), download: z.enum(['0', '1', 'true', 'false']).optional() })
  .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, { message: 'fromDate must be on or before toDate' });

function normalizeInvTemplate(raw: z.infer<typeof invTemplateQuery>['template']): InvoicePdfTemplate {
  if (raw === 'a4_en') {
    return 'a4';
  }

  return raw === 'mini' ? 'mini80mm' : raw;
}
const normalizeVoucherTemplate = (raw: z.infer<typeof voucherTemplateQuery>['template']): VoucherPdfTemplate =>
  raw === 'mini' || raw === 'mini80mm' ? 'mini80mm' : 'a4';
const isDownload = (raw: string | undefined): boolean => raw === '1' || raw === 'true';

function pdfResponse(bytes: Buffer, filenameBase: string, download: boolean) {
  return new Response(new Uint8Array(bytes), { status: 200, headers: buildPdfHeaders(filenameBase, download) });
}

async function assertCostAccess(db: TallymaticDb, orgId: string, actor: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }) {
  if (actor.permissions === undefined) {
    assertActorRole(actor.actorRole, 'owner', 'manager');
  }

  const hidden = await withTenantTx(db, orgId, (tx) => isCostHiddenForActorTx(tx, orgId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin), { accessMode: 'read only' });

  if (hidden) {
    throw new ForbiddenError('Cost and margin access is restricted by role or member policy');
  }
}

export function createPdfRoutes(db: TallymaticDb, adminDb?: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  if (adminDb) {
    router.openapi(
      createRoute({ method: 'get', path: '/api/public/khata/{token}/statement.pdf', tags: ['Public Portal'], request: { params: tokenParam, query: stmtQuery }, responses: { 200: { description: 'Backend vector PDF statement for public Khata customer' } } }),
      async (c) => {
        const { token } = c.req.valid('param');
        const { fromDate, toDate, download } = c.req.valid('query');
        const [match] = await adminDb
          .select({ organizationId: customers.organizationId, customerId: customers.id, portalEnabled: customers.portalEnabled, status: customers.status })
          .from(customers).where(eq(customers.liveKhataToken, token)).limit(1);

        if (!match || !match.portalEnabled || match.status !== 'active') {
          throw new NotFoundError('Khata statement link not found');
        }

        const stmt = await getCustomerStatement(db, match.organizationId, match.customerId, { fromDate, toDate });
        const key = pdfCacheKey('stmt-c', match.organizationId, match.customerId, fromDate, toDate, stmt.rows.length, stmt.closingBalance, stmt.org.name);
        const bytes = await getOrRenderCachedPdf(key, () => renderPartyStatementPdf('customer', { ...stmt, party: stmt.customer }));

        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: { ...buildPdfHeaders(`${stmt.customer.accountNumber}-statement`, isDownload(download)), 'Cache-Control': 'no-store' },
        });
      }
    );
  }

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/invoices/{id}/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: invTemplateQuery }, responses: { 200: { description: 'Backend vector PDF for Sales Invoice / Credit Note' } } }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { template, download } = c.req.valid('query');
      const tpl = normalizeInvTemplate(template);
      const actor = { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') };

      if (tpl === 'journal_fifo') {
        await assertCostAccess(db, c.get('organizationId'), actor);
      }

      const d = await getSalesInvoiceDetail(db, c.get('organizationId'), id, actor);
      const key = pdfCacheKey('si', c.get('organizationId'), id, tpl, d.hideCostAndMargin, d.invoice.status, d.invoice.paid, d.invoice.credited, d.invoice.balanceDue, d.invoice.fbrInvoiceNumber, d.lines.length, d.org.name, d.org.fiscalMode);
      const bytes = await getOrRenderCachedPdf(key, () => renderSalesInvoicePdf(d, tpl));

      return pdfResponse(bytes, d.invoice.invoiceNumber, isDownload(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/receipts/{id}/detail', tags: ['Sales & Tranches'], request: { params: idParam }, responses: { 200: { description: 'Customer receipt detail' } } }),
    async (c) => c.json(await getSalesReceiptDetail(db, c.get('organizationId'), c.req.valid('param').id))
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/receipts/{id}/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: voucherTemplateQuery }, responses: { 200: { description: 'Backend vector PDF for Customer Receipt (SR)' } } }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { template, download } = c.req.valid('query');
      const tpl = normalizeVoucherTemplate(template);
      const d = await getSalesReceiptDetail(db, c.get('organizationId'), id);
      const key = pdfCacheKey('sr', c.get('organizationId'), id, tpl, d.receipt.unallocated, d.receipt.totalSettled, d.allocations.length, d.org.name);

      return pdfResponse(await getOrRenderCachedPdf(key, () => renderSalesReceiptPdf(d, tpl)), d.receipt.voucherNo, isDownload(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/customers/{id}/statement/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: stmtQuery }, responses: { 200: { description: 'Backend vector PDF for Customer Statement' } } }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { fromDate, toDate, download } = c.req.valid('query');
      const stmt = await getCustomerStatement(db, c.get('organizationId'), id, { fromDate, toDate });
      const key = pdfCacheKey('stmt-c', c.get('organizationId'), id, fromDate, toDate, stmt.rows.length, stmt.closingBalance, stmt.org.name);
      const bytes = await getOrRenderCachedPdf(key, () => renderPartyStatementPdf('customer', { ...stmt, party: stmt.customer }));

      return pdfResponse(bytes, `${stmt.customer.accountNumber}-statement`, isDownload(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/bills/{id}/detail', tags: ['Purchases & Payables'], request: { params: idParam }, responses: { 200: { description: 'Supplier bill detail' } } }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'supplier_bills', 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });

      return c.json(await getSupplierBillDetail(db, c.get('organizationId'), c.req.valid('param').id));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/bills/{id}/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: voucherTemplateQuery }, responses: { 200: { description: 'Backend vector PDF for Supplier Bill / Credit (VI/VC)' } } }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'supplier_bills', 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });
      const { id } = c.req.valid('param');
      const { template, download } = c.req.valid('query');
      const tpl = normalizeVoucherTemplate(template);
      const d = await getSupplierBillDetail(db, c.get('organizationId'), id);
      const key = pdfCacheKey('vi', c.get('organizationId'), id, tpl, d.bill.status, d.bill.paid, d.bill.credited, d.bill.balanceDue, d.lines.length, d.org.name);

      return pdfResponse(await getOrRenderCachedPdf(key, () => renderSupplierBillPdf(d, tpl)), d.bill.billNumber, isDownload(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/payments/{id}/detail', tags: ['Purchases & Payables'], request: { params: idParam }, responses: { 200: { description: 'Supplier payment detail' } } }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'supplier_payments', 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });

      return c.json(await getSupplierPaymentDetail(db, c.get('organizationId'), c.req.valid('param').id));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/payments/{id}/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: voucherTemplateQuery }, responses: { 200: { description: 'Backend vector PDF for Supplier Payment (VP/VPW)' } } }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'supplier_payments', 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });
      const { id } = c.req.valid('param');
      const { template, download } = c.req.valid('query');
      const tpl = normalizeVoucherTemplate(template);
      const d = await getSupplierPaymentDetail(db, c.get('organizationId'), id);
      const key = pdfCacheKey('vp', c.get('organizationId'), id, tpl, d.payment.unallocated, d.payment.totalSettled, d.allocations.length, d.org.name);

      return pdfResponse(await getOrRenderCachedPdf(key, () => renderSupplierPaymentPdf(d, tpl)), d.payment.voucherNo, isDownload(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/suppliers/{id}/statement', tags: ['Purchases & Payables'], request: { params: idParam, query: stmtQuery }, responses: { 200: { description: 'Running-balance supplier statement' } } }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'suppliers', 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });
      const { id } = c.req.valid('param');
      const { fromDate, toDate } = c.req.valid('query');

      return c.json(await getSupplierStatement(db, c.get('organizationId'), id, { fromDate, toDate }));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/suppliers/{id}/statement/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: stmtQuery }, responses: { 200: { description: 'Backend vector PDF for Supplier Statement' } } }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'suppliers', 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });
      const { id } = c.req.valid('param');
      const { fromDate, toDate, download } = c.req.valid('query');
      const stmt = await getSupplierStatement(db, c.get('organizationId'), id, { fromDate, toDate });
      const key = pdfCacheKey('stmt-s', c.get('organizationId'), id, fromDate, toDate, stmt.rows.length, stmt.closingBalance, stmt.org.name);
      const bytes = await getOrRenderCachedPdf(key, () => renderPartyStatementPdf('supplier', { ...stmt, party: stmt.supplier }));

      return pdfResponse(bytes, `${stmt.supplier.accountNumber}-statement`, isDownload(download));
    }
  );

  return router;
}
