import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  assignPriceListCustomersSchema,
  createPriceListSchema,
  updatePriceListSchema,
  upsertPriceListRatesSchema,
} from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { serializeSafeCsv } from '../reports/ooxml-xlsx.js';
import {
  assignPriceListCustomers,
  createPriceList,
  removePriceListRate,
  updatePriceList,
  upsertPriceListRates,
} from './price-lists.service.js';
import { getPriceListCustomers, getPriceListExport, getPriceListOptions, getPriceListProducts, getPriceListsOverview } from './price-lists.query.js';

const pageQuery = z.object({
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
const idParam = z.object({ id: z.string().uuid() });
const rateParam = z.object({ id: z.string().uuid(), productId: z.string().uuid() });

export function createPriceListsRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/inventory/price-lists', requireRoles('owner', 'manager'));
  router.put('/api/inventory/price-lists/*', requireRoles('owner', 'manager'));
  router.patch('/api/inventory/price-lists/*', requireRoles('owner', 'manager'));
  router.delete('/api/inventory/price-lists/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/inventory/price-lists',
      tags: ['Inventory'],
      request: { query: pageQuery.extend({ selectedId: z.string().uuid().optional() }) },
      responses: { 200: { description: 'Paged wholesale price lists with assignment and rate counts' } },
    }),
    async (c) => c.json(await getPriceListsOverview(db, c.get('organizationId'), c.req.valid('query')))
  );

  router.openapi(
    createRoute({
      method: 'get', path: '/api/inventory/price-lists/options', tags: ['Inventory'],
      responses: { 200: { description: 'Active Price Lists for tier selection' } },
    }),
    async (c) => c.json(await getPriceListOptions(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'get', path: '/api/inventory/price-lists/{id}/products', tags: ['Inventory'],
      request: { params: idParam, query: pageQuery.extend({ customOnly: z.enum(['0', '1']).optional() }) },
      responses: { 200: { description: 'Paged Products with custom rates from this Price List' } },
    }),
    async (c) => c.json(await getPriceListProducts(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('query')))
  );

  router.openapi(
    createRoute({
      method: 'get', path: '/api/inventory/price-lists/{id}/customers', tags: ['Inventory'],
      request: { params: idParam, query: pageQuery },
      responses: { 200: { description: 'Paged Customers with their assignment to this Price List' } },
    }),
    async (c) => c.json(await getPriceListCustomers(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('query')))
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
      method: 'patch',
      path: '/api/inventory/price-lists/{id}',
      tags: ['Inventory'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updatePriceListSchema } } } },
      responses: { 200: { description: 'Updated price list metadata, default flag, or status' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const priceList = await updatePriceList(db, {
        ...body,
        organizationId: c.get('organizationId'),
        priceListId: id,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, priceList });
    }
  );

  router.openapi(
    createRoute({
      method: 'delete',
      path: '/api/inventory/price-lists/{id}/rates/{productId}',
      tags: ['Inventory'],
      request: { params: rateParam },
      responses: { 200: { description: 'Removed single custom SKU rate from price list' } },
    }),
    async (c) => {
      const { id, productId } = c.req.valid('param');
      const data = await removePriceListRate(db, {
        organizationId: c.get('organizationId'),
        priceListId: id,
        productId,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...data });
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
        scopeCustomerIds: body.scopeCustomerIds,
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
      const pl = await getPriceListExport(db, c.get('organizationId'), id);
      const csv = serializeSafeCsv(
        [
          { key: 'code', label: 'Code', type: 'string' },
          { key: 'name', label: 'Product', type: 'string' },
          { key: 'basePrice', label: 'Base Price', type: 'number' },
          { key: 'customPrice', label: 'Custom Price', type: 'number' },
          { key: 'overrideDiscounts', label: 'Override Discounts', type: 'string' },
        ],
        pl.items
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
