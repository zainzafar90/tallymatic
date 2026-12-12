import { eq } from 'drizzle-orm';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { customers, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { isoDateSchema } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { assertActorPermission, assertActorRole, assertAnyPermission, requireAnyPermission, requirePermission, todayIsoDate, type ActorRole, type ApiEnv } from '../../infra/tenant-context.js';
import { getSupplierBillDetail, getSupplierPaymentDetail } from '../purchases/purchase-detail-and-statement.query.js';
import { getSupplierStatement } from '../purchases/supplier-statement.query.js';
import { getSalesInvoiceDetail } from '../sales/sales-invoice-detail.query.js';
import { getSalesReceiptDetail } from '../sales/sales-receipt-detail.query.js';
import { getCustomerStatement } from '../sales/sales-receipts-and-statement.query.js';
import { createDocumentPdfRoutes } from './document-pdf.routes.js';
import { renderSalesInvoicePdf, type InvoicePdfTemplate } from './invoice-pdf.renderer.js';
import { isCostHiddenForActorTx } from './pdf-access.helper.js';
import { getOrRenderCachedPdf, hashPdfCacheKey } from './pdf-cache.helper.js';
import { buildPdfHeaders } from './pdf-core.helper.js';
import { renderPartyStatementPdf } from './statement-pdf.renderer.js';
import { renderSalesReceiptPdf, renderSupplierBillPdf, renderSupplierPaymentPdf, type VoucherPdfTemplate } from './voucher-pdf.renderer.js';

const idParam = z.object({ id: z.string().uuid() });
const tokenParam = z.object({ token: z.string().min(8).max(128) });
const boolFlag = z.enum(['0', '1', 'true', 'false']).optional();
const invTemplateQuery = z.object({ template: z.enum(['a4', 'a4_en', 'mini', 'mini80mm', 'urdu', 'delivery_note', 'journal_fifo']).default('a4'), download: boolFlag });
const voucherTemplateQuery = z.object({ template: z.enum(['a4', 'mini', 'mini80mm']).default('a4'), download: boolFlag });
const stmtQuery = z
  .object({ fromDate: isoDateSchema.optional(), toDate: isoDateSchema.optional(), detailed: boolFlag, download: boolFlag })
  .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, { message: 'fromDate must be on or before toDate' });

const INV_TEMPLATE_MAP: Record<z.infer<typeof invTemplateQuery>['template'], InvoicePdfTemplate> = {
  a4: 'a4', a4_en: 'a4', mini: 'mini80mm', mini80mm: 'mini80mm', urdu: 'urdu', delivery_note: 'delivery_note', journal_fifo: 'journal_fifo',
};
const normalizeInvTemplate = (raw: z.infer<typeof invTemplateQuery>['template']): InvoicePdfTemplate => INV_TEMPLATE_MAP[raw];
const normalizeVoucherTemplate = (raw: z.infer<typeof voucherTemplateQuery>['template']): VoucherPdfTemplate => (raw === 'mini' || raw === 'mini80mm' ? 'mini80mm' : 'a4');
const isTruthyFlag = (raw: string | undefined): boolean => raw === '1' || raw === 'true';
const pdfResponse = (bytes: Buffer, filenameBase: string, download: boolean) => new Response(new Uint8Array(bytes), { status: 200, headers: buildPdfHeaders(filenameBase, download) });

async function assertCostAccess(db: TezAccountDb, orgId: string, actor: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }) {
  if (actor.permissions === undefined) {
    assertActorRole(actor.actorRole, 'owner', 'manager');
  }

  const hidden = await withTenantTx(db, orgId, (tx) => isCostHiddenForActorTx(tx, orgId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin), { accessMode: 'read only' });

  if (hidden) {
    throw new ForbiddenError('Cost and margin access is restricted by role or member policy');
  }
}

export function createPdfRoutes(db: TezAccountDb, adminDb?: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.route('/', createDocumentPdfRoutes(db));

  router.get('/api/sales/invoices/:id/pdf', requireAnyPermission(['sales_invoices', 'sales_credits'], 'view'));
  router.get('/api/sales/receipts/:id/*', requirePermission('tranche_receipts', 'view'));
  router.get('/api/sales/customers/:id/statement/pdf', requireAnyPermission(['sales_invoices', 'tranche_receipts', 'combined_statements'], 'view'));

  if (adminDb) {
    router.openapi(
      createRoute({ method: 'get', path: '/api/public/khata/{token}/statement.pdf', tags: ['Public Portal'], request: { params: tokenParam, query: stmtQuery }, responses: { 200: { description: 'Backend vector PDF statement for public Khata customer' } } }),
      async (c) => {
        const { token } = c.req.valid('param');
        const { fromDate, toDate, detailed, download } = c.req.valid('query');
        const isDet = isTruthyFlag(detailed);
        const [match] = await adminDb
          .select({ organizationId: customers.organizationId, customerId: customers.id, portalEnabled: customers.portalEnabled, status: customers.status })
          .from(customers).where(eq(customers.liveKhataToken, token)).limit(1);

        if (!match || !match.portalEnabled || match.status !== 'active') {
          throw new NotFoundError('Khata statement link not found');
        }

        const source = await getCustomerStatement(db, match.organizationId, match.customerId, { fromDate, toDate, detailed: isDet });
        const stmt = { ...source, rows: source.rows.map(row => ({ ...row, notes: undefined })) };
        const key = hashPdfCacheKey('stmt-public-c', match.organizationId, { kind: 'customer', day: toDate ? '' : todayIsoDate(), detailed: isDet, stmt });
        const bytes = await getOrRenderCachedPdf(key, () => renderPartyStatementPdf('customer', { ...stmt, party: stmt.customer }));

        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: { ...buildPdfHeaders(`${stmt.customer.accountNumber}-statement`, isTruthyFlag(download)), 'Cache-Control': 'no-store' },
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
      const actor = { actorId: c.get('actorId'), actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') };

      if (tpl === 'journal_fifo') {
        await assertCostAccess(db, c.get('organizationId'), actor);
      }

      const d = await getSalesInvoiceDetail(db, c.get('organizationId'), id, actor);
      const key = hashPdfCacheKey('si', c.get('organizationId'), { tpl, d });
      const bytes = await getOrRenderCachedPdf(key, () => renderSalesInvoicePdf(d, tpl));

      return pdfResponse(bytes, d.invoice.invoiceNumber, isTruthyFlag(download));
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
      const key = hashPdfCacheKey('sr', c.get('organizationId'), { tpl, d });

      return pdfResponse(await getOrRenderCachedPdf(key, () => renderSalesReceiptPdf(d, tpl)), d.receipt.voucherNo, isTruthyFlag(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/sales/customers/{id}/statement/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: stmtQuery }, responses: { 200: { description: 'Backend vector PDF for Customer Statement' } } }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { fromDate, toDate, detailed, download } = c.req.valid('query');
      const isDet = isTruthyFlag(detailed);
      const stmt = await getCustomerStatement(db, c.get('organizationId'), id, { fromDate, toDate, includeClaimItems: true, detailed: isDet });
      const key = hashPdfCacheKey('stmt-c', c.get('organizationId'), { kind: 'customer', day: toDate ? '' : todayIsoDate(), detailed: isDet, stmt });
      const bytes = await getOrRenderCachedPdf(key, () => renderPartyStatementPdf('customer', { ...stmt, party: stmt.customer }));

      return pdfResponse(bytes, `${stmt.customer.accountNumber}-statement`, isTruthyFlag(download));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/bills/{id}/detail', tags: ['Purchases & Payables'], request: { params: idParam }, responses: { 200: { description: 'Supplier bill detail' } } }),
    async (c) => {
      assertAnyPermission(c.get('permissions'), c.get('isOrgAdmin'), ['supplier_bills', 'supplier_credits'], 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });

      return c.json(await getSupplierBillDetail(db, c.get('organizationId'), c.req.valid('param').id, { isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') }));
    }
  );

  router.openapi(
    createRoute({ method: 'get', path: '/api/purchases/bills/{id}/pdf', tags: ['Documents & PDF'], request: { params: idParam, query: voucherTemplateQuery }, responses: { 200: { description: 'Backend vector PDF for Supplier Bill / Credit (VI/VC)' } } }),
    async (c) => {
      assertAnyPermission(c.get('permissions'), c.get('isOrgAdmin'), ['supplier_bills', 'supplier_credits'], 'view');
      await assertCostAccess(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') });
      const { id } = c.req.valid('param');
      const { template, download } = c.req.valid('query');
      const tpl = normalizeVoucherTemplate(template);
      const d = await getSupplierBillDetail(db, c.get('organizationId'), id, { isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') });
      const key = hashPdfCacheKey('vi', c.get('organizationId'), { tpl, d });

      return pdfResponse(await getOrRenderCachedPdf(key, () => renderSupplierBillPdf(d, tpl)), d.bill.billNumber, isTruthyFlag(download));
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
      const key = hashPdfCacheKey('vp', c.get('organizationId'), { tpl, d });

      return pdfResponse(await getOrRenderCachedPdf(key, () => renderSupplierPaymentPdf(d, tpl)), d.payment.voucherNo, isTruthyFlag(download));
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
      const key = hashPdfCacheKey('stmt-s', c.get('organizationId'), { kind: 'supplier', day: toDate ? '' : todayIsoDate(), stmt });
      const bytes = await getOrRenderCachedPdf(key, () => renderPartyStatementPdf('supplier', { ...stmt, party: stmt.supplier }));

      return pdfResponse(bytes, `${stmt.supplier.accountNumber}-statement`, isTruthyFlag(download));
    }
  );

  return router;
}
