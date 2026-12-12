import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  configureIntegrationSchema,
  octalImportSchema,
  portalPaymentNotifySchema,
  queueOutboundMessageSchema,
  toggleOrgAddonSchema,
  updateOrgPlanSchema,
} from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { requireOrgAdmin, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { getPublicKhataByToken } from '../khata/public-khata.query.js';
import { serializeSafeCsv } from '../reports/ooxml-xlsx.js';
import {
  configureIntegration,
  ingestShopifyWebhookOrder,
  queueOutboundMessage,
  submitPublicPortalPaymentProof,
} from './integrations.service.js';
import { createSmsLogRoutes } from './sms-log.routes.js';
import { createShopifyOrderRoutes } from './shopify-orders.routes.js';
import { runOctalDataImport } from './octal-importer.service.js';
import { getPlatformOverview, toggleOrganizationAddon, updateOrganizationPlan } from './saas-plans.service.js';

const tokenParam = z.object({ token: z.string().min(8).max(128) });
const slugParam = z.object({ orgSlug: z.string().min(2).max(120) });

export function createPlatformRoutes(db: TezAccountDb, adminDb: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/platform/overview', requireRoles('owner', 'manager'));
  router.post('/api/platform/plan', requireRoles('owner'), requireOrgAdmin());
  router.post('/api/platform/addons', requireRoles('owner'), requireOrgAdmin());
  router.post('/api/platform/integrations', requireRoles('owner', 'manager'));
  router.post('/api/platform/import', requireRoles('owner', 'manager'));
  router.post('/api/platform/messages', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({ method: 'get', path: '/api/platform/overview', tags: ['Platform & SaaS'], responses: { 200: { description: 'SaaS plans, addons, integrations, messages, imports, portal proofs' } } }),
    async (c) => c.json(await getPlatformOverview(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/platform/plan',
      tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: updateOrgPlanSchema } } } },
      responses: { 200: { description: 'Updated organization SaaS plan' } },
    }),
    async (c) => {
      const data = await updateOrganizationPlan(adminDb, db, {
        ...c.req.valid('json'), organizationId: c.get('organizationId'),
        actorId: c.get('actorId'), billingAdminToken: c.req.header('X-Billing-Admin-Token'),
      });

      return c.json({ ok: true, subscription: data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/platform/addons',
      tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: toggleOrgAddonSchema } } } },
      responses: { 200: { description: 'Toggled SaaS add-on' } },
    }),
    async (c) => {
      const data = await toggleOrganizationAddon(db, {
        ...c.req.valid('json'), organizationId: c.get('organizationId'),
        actorId: c.get('actorId'), billingAdminToken: c.req.header('X-Billing-Admin-Token'),
      });

      return c.json({ ok: true, addon: data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post', path: '/api/platform/integrations',
      tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: configureIntegrationSchema } } } },
      responses: { 200: { description: 'Configured integration provider' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const data = await configureIntegration(db, { ...body, organizationId: c.get('organizationId'), actorId: c.get('actorId') });

      return c.json({ ok: true, integration: data });
    }
  );

  router.openapi(
    createRoute({
      method: 'post', path: '/api/platform/messages', tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: queueOutboundMessageSchema } } } },
      responses: { 201: { description: 'Queued outbound WhatsApp/Email/SMS notification' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const data = await queueOutboundMessage(db, { ...body, organizationId: c.get('organizationId'), actorId: c.get('actorId') });

      return c.json({ ok: true, message: data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/platform/import',
      tags: ['Platform & SaaS'],
      request: { body: { content: { 'application/json': { schema: octalImportSchema } } } },
      responses: { 201: { description: 'Validated or imported Octal CSV dataset' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const data = await runOctalDataImport(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, import: data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/public/khata/{token}/notify-payment',
      tags: ['Public Portal'],
      request: { params: tokenParam, body: { content: { 'application/json': { schema: portalPaymentNotifySchema } } } },
      responses: { 201: { description: 'Submitted customer portal payment proof' } },
    }),
    async (c) => {
      const { token } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await submitPublicPortalPaymentProof(adminDb, db, { ...body, token });

      return c.json({ ok: true, paymentProof: data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/public/khata/{token}/export.csv',
      tags: ['Public Portal'],
      request: { params: tokenParam },
      responses: { 200: { description: 'Download formula-safe CSV statement for public Khata customer' } },
    }),
    async (c) => {
      const { token } = c.req.valid('param');
      const data = await getPublicKhataByToken(adminDb, db, token);

      if (!data) {
        throw new NotFoundError('Khata statement link not found');
      }

      const csv = serializeSafeCsv(
        [
          { key: 'invoiceNumber', label: 'Invoice #', type: 'string' },
          { key: 'invoiceDate', label: 'Date', type: 'string' },
          { key: 'dueDate', label: 'Due Date', type: 'string' },
          { key: 'total', label: 'Total', type: 'number' },
          { key: 'paid', label: 'Paid', type: 'number' },
          { key: 'balanceDue', label: 'Balance Due', type: 'number' },
          { key: 'status', label: 'Status', type: 'string' },
        ],
        data.party.invoices.map((i) => ({
          invoiceNumber: i.invoiceNumber,
          invoiceDate: i.invoiceDate,
          dueDate: i.dueDate,
          total: i.total,
          paid: i.paid,
          balanceDue: i.balanceDue,
          status: i.status,
        }))
      );

      const safeAcc = data.party.accountNumber.replace(/[^a-zA-Z0-9_-]/g, '_');

      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="khata-${safeAcc}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }
  );

  router.openapi(
    createRoute({
      method: 'post', path: '/api/public/webhooks/shopify/{orgSlug}',
      tags: ['Public Portal'],
      request: { params: slugParam },
      responses: { 201: { description: 'Ingested HMAC-verified Shopify order into Sales Orders' } },
    }),
    async (c) => {
      const { orgSlug } = c.req.valid('param');
      const rawBody = await c.req.text();
      const data = await ingestShopifyWebhookOrder(adminDb, db, {
        orgSlug,
        rawBody,
        signatureHeader: c.req.header('X-Shopify-Hmac-Sha256'),
      });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.route('/', createSmsLogRoutes(db));

  return router.route('/', createShopifyOrderRoutes(db));
}
