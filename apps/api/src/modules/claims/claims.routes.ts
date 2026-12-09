import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { logWarrantyClaimSchema, settleQuarantineLotSchema, settleSupplierRmaSchema } from '@tallymatic/shared';
import { requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { settleQuarantineLot } from './quarantine-lot-rma.service.js';
import { settleSupplierRma } from './supplier-rma.service.js';
import { logWarrantyClaim } from './warranty-claim.service.js';

export function createClaimsRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/claims', requireRoles('owner', 'manager', 'clerk'), requirePermission('customer_claims', 'add'));
  router.post('/api/claims/settle-rma', requireRoles('owner', 'manager'), requirePermission('supplier_rma', 'approve'));
  router.post('/api/claims/settle-quarantine-lot', requireRoles('owner', 'manager'), requirePermission('supplier_rma', 'approve'));

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/claims',
      tags: ['Warranty & Claims RMA'],
      request: {
        body: { content: { 'application/json': { schema: logWarrantyClaimSchema } } },
      },
      responses: {
        201: { description: 'Logged warranty claim with quarantine stock & Pro-Rata/Clearing adjustment' },
        400: { description: 'Validation or expired warranty error' },
        403: { description: 'Manager or owner role required for expired warranty override' },
        409: { description: 'Idempotency or state conflict' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { claim, eligibility, replayed } = await logWarrantyClaim(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorCanOverrideWarranty: c.get('canOverrideWarranty'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json(
        { ok: true, claimId: claim.id, claimNumber: claim.claimNumber, eligibilityStatus: eligibility.status, replayed },
        201
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/claims/settle-rma',
      tags: ['Warranty & Claims RMA'],
      request: {
        body: { content: { 'application/json': { schema: settleSupplierRmaSchema } } },
      },
      responses: {
        200: { description: 'Settled Supplier RMA against Quarantine Claim Stock' },
        400: { description: 'Validation error' },
        409: { description: 'Illegal state transition or quarantine stock depleted' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const result = await settleSupplierRma(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...result });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/claims/settle-quarantine-lot',
      tags: ['Warranty & Claims RMA'],
      request: {
        body: { content: { 'application/json': { schema: settleQuarantineLotSchema } } },
      },
      responses: {
        200: { description: 'Settled standalone quarantine stock lot via supplier replacement, credit, or write-off' },
        400: { description: 'Validation error' },
        409: { description: 'Lot linked to open claim or quarantine stock depleted' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const result = await settleQuarantineLot(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...result });
    }
  );

  return router;
}
