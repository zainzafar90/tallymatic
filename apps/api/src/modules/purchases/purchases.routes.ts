import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { withTenantTx, type TallymaticDb } from '@tallymatic/db';
import {
  createPurchaseOrderSchema,
  createSupplierBillSchema,
  createSupplierCreditSchema,
  recordSupplierPaymentSchema,
} from '@tallymatic/shared';
import { ForbiddenError } from '../../infra/errors.js';
import { parseListPageQuery } from '../../infra/pagination.helper.js';
import { assertActorPermission, assertPermissionOrRole, requireAnyPermission, requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { createPurchaseOrder } from './purchase-order.service.js';
import { getPurchasesOverview } from './purchases.query.js';
import { createSupplierBill } from './supplier-bill.service.js';
import { createSupplierCredit } from './supplier-credit.service.js';
import { recordSupplierPayment } from './supplier-payment.service.js';

export function createPurchasesRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/purchases/overview', requireAnyPermission(['suppliers', 'purchase_orders', 'supplier_bills', 'supplier_payments', 'supplier_credits'], 'view'));
  router.post('/api/purchases/*', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/purchases/*', async (c, next) => {
    const orgId = c.get('organizationId');
    const hideCost = await withTenantTx(
      db,
      orgId,
      (tx) => isCostHiddenForActorTx(tx, orgId, c.get('actorId'), c.get('actorRole'), c.get('permissions'), c.get('hideCostAndMargin')),
      { accessMode: 'read only' }
    );

    if (hideCost) {
      throw new ForbiddenError('Purchasing cost transactions are restricted by role or member cost policy');
    }

    await next();
  });
  router.post('/api/purchases/orders', requirePermission('purchase_orders', 'add'));
  router.post('/api/purchases/bills', requirePermission('supplier_bills', 'add'));
  router.post('/api/purchases/payments', requirePermission('supplier_payments', 'add'));
  router.post('/api/purchases/credits', requirePermission('supplier_credits', 'add'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/purchases/overview',
      tags: ['Purchases & Payables'],
      responses: { 200: { description: 'Suppliers, POs, Supplier Bills, and Supplier Payments' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());
      const data = await getPurchasesOverview(db, c.get('organizationId'), {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      }, page.isActive ? page : undefined);

      return c.json(data);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/purchases/orders',
      tags: ['Purchases & Payables'],
      request: { body: { content: { 'application/json': { schema: createPurchaseOrderSchema } } } },
      responses: { 201: { description: 'Created Purchase Order' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { purchaseOrder, replayed } = await createPurchaseOrder(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, purchaseOrder, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/purchases/bills',
      tags: ['Purchases & Payables'],
      request: { body: { content: { 'application/json': { schema: createSupplierBillSchema } } } },
      responses: { 201: { description: 'Posted Supplier Bill with dual-clock stock lots and FIFO layers' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      if (body.allowOverbilling) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'po_overbilling', 'approve', 'owner', 'manager');
      }

      if (body.inlinePayment) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'supplier_payments', 'add');
      }

      if (body.expenseLines?.some((line) => Boolean(line.assetMeta) || line.lineRole === 'fixed_asset')) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'asset_register', 'add');
      }

      const { bill, replayed } = await createSupplierBill(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, bill, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/purchases/payments',
      tags: ['Purchases & Payables'],
      request: { body: { content: { 'application/json': { schema: recordSupplierPaymentSchema } } } },
      responses: { 201: { description: 'Posted Supplier Payment (VP/VPW)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { payment, replayed } = await recordSupplierPayment(db, {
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
      path: '/api/purchases/credits',
      tags: ['Purchases & Payables'],
      request: { body: { content: { 'application/json': { schema: createSupplierCreditSchema } } } },
      responses: { 201: { description: 'Posted Supplier Credit / Purchase Return (VC)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { credit, replayed } = await createSupplierCredit(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, credit, replayed }, 201);
    }
  );

  return router;
}
