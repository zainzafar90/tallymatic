import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import {
  createTaxRateSchema,
  enqueueFiscalOutboxSchema,
  irisAnnexQuerySchema,
  remitWhtPaymentSchema,
} from '@tezaccount/shared';
import { ForbiddenError } from '../../infra/errors.js';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { getIrisAnnexH1, getIrisAnnexJ, rowsToCsv } from './iris-annex.query.js';
import { getTaxOverview } from './tax.query.js';
import { createTaxRate, enqueueFiscalInvoiceOutbox, remitWhtToFbr } from './tax.service.js';

async function assertTaxExportAccess(db: TezAccountDb, orgId: string, actor: CostActorContext) {
  const hidden = await withTenantTx(
    db,
    orgId,
    (tx) => isCostHiddenForActorTx(tx, orgId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin),
    { accessMode: 'read only' }
  );

  if (hidden) {
    throw new ForbiddenError('Tax compliance exports are restricted by role or member policy');
  }
}

export function createTaxRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/tax/rates', requireRoles('owner', 'manager'));
  router.post('/api/tax/wht-payments', requireRoles('owner', 'manager'));
  router.post('/api/tax/fiscal-outbox/enqueue', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/tax/overview',
      tags: ['Tax & IRIS'],
      responses: { 200: { description: 'Tax liabilities, regional rates, and FBR outbox queue' } },
    }),
    async (c) =>
      c.json(
        await getTaxOverview(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/tax/rates',
      tags: ['Tax & IRIS'],
      request: { body: { content: { 'application/json': { schema: createTaxRateSchema } } } },
      responses: { 201: { description: 'Created tax rate (GST / ADT / FED / WHT)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { rate, replayed } = await createTaxRate(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, rate, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/tax/wht-payments',
      tags: ['Tax & IRIS'],
      request: { body: { content: { 'application/json': { schema: remitWhtPaymentSchema } } } },
      responses: { 201: { description: 'Posted FBR WHT remittance voucher' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { payment, replayed } = await remitWhtToFbr(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, payment, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/tax/fiscal-outbox/enqueue',
      tags: ['Tax & IRIS'],
      request: { body: { content: { 'application/json': { schema: enqueueFiscalOutboxSchema } } } },
      responses: { 201: { description: 'Enqueued FBR S.R.O. 709 fiscal outbox event' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const res = await enqueueFiscalInvoiceOutbox(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/tax/iris/annex-h1',
      tags: ['Tax & IRIS'],
      request: { query: irisAnnexQuerySchema.strict() },
      responses: { 200: { description: 'FBR IRIS Annexure H1 (JSON or CSV)' } },
    }),
    async (c) => {
      await assertTaxExportAccess(db, c.get('organizationId'), {
        actorId: c.get('actorId'), actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
      });
      const q = c.req.valid('query');
      const rows = await getIrisAnnexH1(db, c.get('organizationId'), { fromDate: q.fromDate, toDate: q.toDate });

      if (q.format === 'csv') {
        return c.text(rowsToCsv(rows), 200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="iris-annex-h1.csv"',
        });
      }

      return c.json({ annex: 'H1', rows });
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/tax/iris/annex-j',
      tags: ['Tax & IRIS'],
      request: { query: irisAnnexQuerySchema.strict() },
      responses: { 200: { description: 'FBR IRIS Annexure J (JSON or CSV)' } },
    }),
    async (c) => {
      await assertTaxExportAccess(db, c.get('organizationId'), {
        actorId: c.get('actorId'), actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
      });
      const q = c.req.valid('query');
      const rows = await getIrisAnnexJ(db, c.get('organizationId'), { fromDate: q.fromDate, toDate: q.toDate });

      if (q.format === 'csv') {
        return c.text(rowsToCsv(rows), 200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="iris-annex-j.csv"',
        });
      }

      return c.json({ annex: 'J', rows });
    }
  );

  return router;
}
