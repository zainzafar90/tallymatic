import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { parseListPageQuery, resolvePage } from '../../infra/pagination.helper.js';
import { assertPermissionOrRole, requirePermission, type ApiEnv } from '../../infra/tenant-context.js';
import { getShopifyStock } from './shopify-stock.query.js';
import { getStockHistory } from './stock-history.query.js';
import { listLabelLots } from './inventory-labels.query.js';
import { listStockTransfersPage, listWarehousesPage } from './warehouses-list.query.js';

export function createInventoryListRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/inventory/warehouses', requirePermission('warehouses', 'view'));
  router.get('/api/inventory/transfers', requirePermission('stock_transfers', 'view'));
  router.get('/api/inventory/labels', requirePermission('barcode_labels', 'view'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/warehouses',
      tags: ['Inventory & Warehouses'],
      responses: { 200: { description: 'Paged warehouse locations with filtered totals' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(await listWarehousesPage(db, c.get('organizationId'), { ...resolvePage(page), q: page.q }));
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/transfers',
      tags: ['Inventory & Warehouses'],
      responses: { 200: { description: 'Paged stock transfers with filtered totals' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(
        await listStockTransfersPage(db, c.get('organizationId'), {
          ...resolvePage(page),
          q: page.q,
          actor: {
            actorId: c.get('actorId'),
            actorRole: c.get('actorRole'),
            hideCostAndMargin: c.get('hideCostAndMargin'),
            permissions: c.get('permissions'),
          },
        })
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/labels',
      tags: ['Inventory & Warehouses'],
      responses: { 200: { description: 'Paged barcode label lot picker with filtered totals' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(await listLabelLots(db, c.get('organizationId'), { ...resolvePage(page, 24), q: page.q }));
    }
  );

  router.get('/api/inventory/stock-history', requirePermission('stock_lots', 'view'), async c =>
    c.json(await getStockHistory(db, c.get('organizationId'), c.req.query()))
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/shopify-stock',
      tags: ['Inventory & Warehouses'],
      request: { query: z.object({ warehouseId: z.string().uuid() }) },
      responses: { 200: { description: 'Product SKU and exact Warehouse quantities in base units' } },
    }),
    async c => {
      for (const resource of ['warehouses', 'stock_lots', 'products', 'shopify_sync']) {
        assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), resource, 'view', 'owner');
      }

      return c.json(await getShopifyStock(db, c.get('organizationId'), c.req.valid('query').warehouseId));
    }
  );

  return router;
}
