import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { stockAdjustmentSchema } from '@tallymatic/shared';
import { todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';
import { getShelfWarrantyBoard } from './shelf-warranty.query.js';
import { recordStockAdjustment } from './stock-adjustment.service.js';

export function createInventoryRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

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
      const board = await getShelfWarrantyBoard(db, c.get('organizationId'), todayIsoDate());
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
      },
    }),
    async (c) => {
      try {
        const body = c.req.valid('json');
        const res = await recordStockAdjustment(db, {
          ...body,
          organizationId: c.get('organizationId'),
        });
        return c.json({ ok: true, ...res }, 201);
      } catch (err) {
        return c.json({ ok: false, error: err instanceof Error ? err.message : 'Adjustment failed' }, 400);
      }
    }
  );

  return router;
}
