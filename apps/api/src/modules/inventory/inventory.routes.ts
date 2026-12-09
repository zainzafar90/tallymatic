import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { stockAdjustmentSchema } from '@tallymatic/shared';
import { parseListPageQuery, resolvePage } from '../../infra/pagination.helper.js';
import { assertActorPermission, requireRoles, todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';
import { getProductCostInsight } from './product-cost-insight.query.js';
import { getShelfWarrantyBoard } from './shelf-warranty.query.js';
import { recordStockAdjustment } from './stock-adjustment.service.js';

const prodIdParam = z.object({ id: z.string().uuid() });

export function createInventoryRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/inventory/adjustments', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/products/{id}/cost-insight',
      tags: ['Inventory & Shelf-Warranty'],
      request: { params: prodIdParam },
      responses: {
        200: { description: 'Latest supplier bill rate and stock-on-hand weighted average cost' },
        403: { description: 'Cost visibility restricted for actor role' },
      },
    }),
    async (c) => {
      const insight = await getProductCostInsight(db, c.get('organizationId'), c.req.valid('param').id, {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      });

      return c.json(insight);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/shelf-warranty',
      tags: ['Inventory & Shelf-Warranty'],
      responses: {
        200: { description: 'Active stock lots ranked by supplier shelf-warranty & physical expiry urgency' },
      },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());
      const board = await getShelfWarrantyBoard(db, c.get('organizationId'), todayIsoDate(), {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      }, { ...resolvePage(page), q: page.q });

      return c.json(board);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/inventory/adjustments',
      tags: ['Inventory & Shelf-Warranty'],
      request: {
        body: { content: { 'application/json': { schema: stockAdjustmentSchema } } },
      },
      responses: {
        201: { description: 'Posted stock adjustment with FIFO cost layers' },
        400: { description: 'Validation error' },
        409: { description: 'Idempotency conflict' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');

      assertActorPermission(
        c.get('permissions'),
        c.get('isOrgAdmin'),
        body.direction === 'in' ? 'stock_adjust_in' : 'stock_adjust_out',
        'add'
      );
      const res = await recordStockAdjustment(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, voucherNo: res.voucherNo, totalCost: res.totalCost, splitCount: res.splitCount, replayed: res.replayed }, 201);
    }
  );

  return router;
}
