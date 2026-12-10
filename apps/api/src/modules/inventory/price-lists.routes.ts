import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  assignPriceListCustomersSchema,
  createPriceListSchema,
  upsertPriceListRatesSchema,
} from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { serializeSafeCsv } from '../reports/ooxml-xlsx.js';
import {
  assignPriceListCustomers,
  createPriceList,
  getPriceListsOverview,
  upsertPriceListRates,
} from './price-lists.service.js';

const idParam = z.object({ id: z.string().uuid() });

export function createPriceListsRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/inventory/price-lists', requireRoles('owner', 'manager'));
  router.put('/api/inventory/price-lists/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/price-lists',
      tags: ['Inventory'],
      responses: { 200: { description: 'Wholesale price lists, custom product rates, and customer assignments' } },
    }),
    async (c) => c.json(await getPriceListsOverview(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/inventory/price-lists',
      tags: ['Inventory'],
      request: { body: { content: { 'application/json': { schema: createPriceListSchema } } } },
      responses: { 201: { description: 'Created price list' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const created = await createPriceList(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, priceList: created }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/api/inventory/price-lists/{id}/rates',
      tags: ['Inventory'],
      request: { params: idParam, body: { content: { 'application/json': { schema: upsertPriceListRatesSchema } } } },
      responses: { 200: { description: 'Updated price list product rates' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await upsertPriceListRates(db, {
        organizationId: c.get('organizationId'),
        priceListId: id,
        items: body.items,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'put',
      path: '/api/inventory/price-lists/{id}/customers',
      tags: ['Inventory'],
      request: { params: idParam, body: { content: { 'application/json': { schema: assignPriceListCustomersSchema } } } },
      responses: { 200: { description: 'Updated price list customer assignments' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await assignPriceListCustomers(db, {
        organizationId: c.get('organizationId'),
        priceListId: id,
        customerIds: body.customerIds,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/price-lists/{id}/export.csv',
      tags: ['Inventory'],
      request: { params: idParam },
      responses: { 200: { description: 'Export price list rates as formula-safe CSV' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const overview = await getPriceListsOverview(db, c.get('organizationId'));
      const pl = overview.priceLists.find((p) => p.id === id);

      if (!pl) {
        throw new NotFoundError('Price list not found');
      }

      const csv = serializeSafeCsv(
        [
          { key: 'code', label: 'Code', type: 'string' },
          { key: 'name', label: 'Product', type: 'string' },
          { key: 'basePrice', label: 'Base Price', type: 'number' },
          { key: 'customPrice', label: 'Custom Price', type: 'number' },
          { key: 'overrideDiscounts', label: 'Override Discounts', type: 'string' },
        ],
        pl.items.map((i) => ({
          code: i.productCode,
          name: i.productName,
          basePrice: i.basePrice,
          customPrice: i.customPrice,
          overrideDiscounts: i.overrideDiscounts ? 'Yes' : 'No',
        }))
      );
      const safeName = pl.name.replace(/[^a-zA-Z0-9_-]/g, '_');

      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="price-list-${safeName}.csv"`,
        },
      });
    }
  );

  return router;
}
