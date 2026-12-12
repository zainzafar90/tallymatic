import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { documentTemplateSchema } from '@tezaccount/shared';
import { requireAnyPermission, requirePermission, type ApiEnv } from '../../infra/tenant-context.js';
import { journalPrintTx } from './journal-pdf.query.js';
import { dispatchPrintTx } from './dispatch-pdf.query.js';
import { renderDocumentPdf } from './document-pdf.renderer.js';
import { purchaseOrderPrintTx, salesOrderPrintTx } from './order-pdf.query.js';
import { buildPdfHeaders } from './pdf-core.helper.js';
import { loadPrintSettingsTx } from './pdf-letterhead.query.js';

const request = {
  params: z.object({ id: z.string().uuid() }),
  query: z.object({ template: documentTemplateSchema.optional() }),
};

const documents = [
  { path: '/api/accounting/journals/{id}/pdf', permission: ['gl_daybook', 'manual_journals'], template: 'journalTemplate', load: journalPrintTx },
  { path: '/api/sales/orders/{id}/pdf', permission: 'sales_orders', template: 'salesOrderTemplate', load: salesOrderPrintTx },
  { path: '/api/purchases/orders/{id}/pdf', permission: 'purchase_orders', template: 'purchaseOrderTemplate', load: purchaseOrderPrintTx },
  { path: '/api/sales/dispatches/{id}/pdf', permission: 'gdn', template: 'dispatchTemplate', load: dispatchPrintTx },
] as const;

export function createDocumentPdfRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/sales/dispatches/:id/pdf', requirePermission('sales_orders', 'view'));

  for (const { path, permission, template, load } of documents) {
    const scopes = typeof permission === 'string' ? [permission] : permission;

    router.openapi(createRoute({
      method: 'get', path, request, tags: ['Documents & PDF'],
      middleware: [requireAnyPermission(scopes, 'view'), requireAnyPermission(scopes, 'print')] as const,
      responses: { 200: { description: 'Printable document on A4 or 80mm paper' } },
    }), async c => {
      const { id } = c.req.valid('param');
      const requested = c.req.valid('query').template;
      const { org, document, paper } = await withTenantTx(db, c.var.organizationId, async tx => {
        const { org, preferences } = await loadPrintSettingsTx(tx, c.var.organizationId);
        const document = await load(tx, c.var, id, org);

        return { org, document, paper: requested ?? preferences[template] ?? 'a4' };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
      const bytes = await renderDocumentPdf(org, document, paper);

      return new Response(new Uint8Array(bytes), { headers: buildPdfHeaders(document.number, false) });
    });
  }

  return router;
}
