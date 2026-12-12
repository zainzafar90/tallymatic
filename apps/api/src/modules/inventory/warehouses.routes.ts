import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createStockTransferSchema,
  createUomSchema,
  createWarehouseSchema,
  upsertProductUomSchema,
} from '@tezaccount/shared';
import { requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { buildPdfHeaders } from '../pdf/pdf-core.helper.js';
import { parseListPageQuery, resolvePage } from '../../infra/pagination.helper.js';
import { renderShelfLabelsPdf } from './inventory-labels-pdf.service.js';
import { listStockAdjustments } from './stock-adjustments.query.js';
import { createUom, getWarehousesAndUomsOverview, upsertProductUom } from './uom-labels.service.js';
import { createWarehouse, transferStockBetweenWarehouses } from './warehouse-transfer.service.js';

const prodParam = z.object({ id: z.string().uuid() });

export function createWarehouseRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/inventory/labels/pdf', requirePermission('barcode_labels', 'print'));
  router.post('/api/inventory/warehouses', requireRoles('owner', 'manager'));
  router.post('/api/inventory/transfers', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/inventory/uoms', requireRoles('owner', 'manager'));
  router.post('/api/inventory/products/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/warehouses-overview',
      tags: ['Inventory & Warehouses'],
      responses: { 200: { description: 'Warehouses, transfers, multi-UOM packs, and barcode/QR labels' } },
    }),
    async (c) =>
      c.json(
        await getWarehousesAndUomsOverview(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/adjustments',
      tags: ['Inventory & Warehouses'],
      responses: { 200: { description: 'Recent stock adjustments register' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());
      const dir = c.req.query('direction');

      return c.json(
        await listStockAdjustments(
          db,
          c.get('organizationId'),
          {
            actorId: c.get('actorId'),
            actorRole: c.get('actorRole'),
            hideCostAndMargin: c.get('hideCostAndMargin'),
            permissions: c.get('permissions'),
          },
          { ...resolvePage(page), q: page.q, direction: dir === 'in' || dir === 'out' ? dir : undefined }
        )
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/labels/pdf',
      tags: ['Inventory & Warehouses'],
      request: { query: z.object({ barcodeTemplate: z.string().uuid().optional(), download: z.string().optional() }) },
      responses: { 200: { description: 'Printable shelf barcode and warranty labels PDF' } },
    }),
    async (c) => {
      const pdf = await renderShelfLabelsPdf(db, c.get('organizationId'), c.req.valid('query').barcodeTemplate);
      const download = c.req.query('download') === '1';

      return new Response(new Uint8Array(pdf), { status: 200, headers: buildPdfHeaders('shelf-labels', download) });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/inventory/warehouses',
      tags: ['Inventory & Warehouses'],
      request: { body: { content: { 'application/json': { schema: createWarehouseSchema } } } },
      responses: { 201: { description: 'Created warehouse location' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { warehouse, replayed } = await createWarehouse(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, warehouse, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/inventory/transfers',
      tags: ['Inventory & Warehouses'],
      request: { body: { content: { 'application/json': { schema: createStockTransferSchema } } } },
      responses: { 201: { description: 'Executed dual-clock lot preserving warehouse transfer' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { transfer, replayed } = await transferStockBetweenWarehouses(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, transfer, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/inventory/uoms',
      tags: ['Inventory & Warehouses'],
      request: { body: { content: { 'application/json': { schema: createUomSchema } } } },
      responses: { 201: { description: 'Created unit of measure' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const res = await createUom(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/inventory/products/{id}/uoms',
      tags: ['Inventory & Warehouses'],
      request: {
        params: prodParam,
        body: { content: { 'application/json': { schema: upsertProductUomSchema } } },
      },
      responses: { 201: { description: 'Configured secondary product UOM conversion' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const res = await upsertProductUom(db, {
        ...body,
        productId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  return router;
}
