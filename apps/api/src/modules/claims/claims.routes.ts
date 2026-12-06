import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { logWarrantyClaimSchema, settleSupplierRmaSchema } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { settleSupplierRma } from './supplier-rma.service.js';
import { logWarrantyClaim } from './warranty-claim.service.js';

export function createClaimsRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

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
      },
    }),
    async (c) => {
      try {
        const body = c.req.valid('json');
        const { claim, eligibility } = await logWarrantyClaim(db, {
          ...body,
          organizationId: c.get('organizationId'),
        });
        return c.json(
          { ok: true, claimNumber: claim.claimNumber, eligibilityStatus: eligibility.status },
          201
        );
      } catch (err) {
        return c.json({ ok: false, error: err instanceof Error ? err.message : 'Failed to log claim' }, 400);
      }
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
      },
    }),
    async (c) => {
      try {
        const body = c.req.valid('json');
        const result = await settleSupplierRma(db, {
          ...body,
          organizationId: c.get('organizationId'),
        });
        return c.json({ ok: true, ...result });
      } catch (err) {
        return c.json({ ok: false, error: err instanceof Error ? err.message : 'Failed to settle RMA' }, 400);
      }
    }
  );

  return router;
}
