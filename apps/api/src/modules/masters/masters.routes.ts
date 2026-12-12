import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createBusinessUnitSchema, createCustomerSchema, createProductSchema, createSupplierSchema,
  updateBusinessUnitSchema, updateCustomerSchema, updateProductSchema, updateSupplierSchema,
} from '@tezaccount/shared';
import { parseListPageQuery } from '../../infra/pagination.helper.js';
import { canActorViewPublicKhata, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { createBusinessUnit, updateBusinessUnit } from './business-unit-masters.service.js';
import { createCustomer, updateCustomer } from './customer-masters.service.js';
import { createMasterCardRoutes } from './master-card.routes.js';
import { getMastersOverview } from './masters.query.js';
import { createProduct, updateProduct } from './product-masters.service.js';
import { createSupplier, updateSupplier } from './supplier-masters.service.js';

const idParamSchema = z.object({ id: z.string().uuid() });

export function createMastersRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.route('/', createMasterCardRoutes(db));
  router.post('/api/masters/*', requireRoles('owner', 'manager'));
  router.patch('/api/masters/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({ method: 'get', path: '/api/masters', tags: ['Masters'], responses: { 200: { description: 'Customers, suppliers, products, business units, banks, and UOMs' } } }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());

      return c.json(
        await getMastersOverview(db, c.get('organizationId'), { actorId: c.get('actorId'), actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions') }, page.isActive ? page : undefined)
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/masters/customers',
      tags: ['Masters'],
      request: { body: { content: { 'application/json': { schema: createCustomerSchema } } } },
      responses: { 201: { description: 'Created customer' }, 400: { description: 'Validation error' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const hidePortalToken = !canActorViewPublicKhata({ actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') });
      const { customer, replayed } = await createCustomer(db, {
        ...body,
        organizationId: c.get('organizationId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
        hidePortalToken,
      });

      return c.json({ ok: true, customer, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/masters/customers/{id}',
      tags: ['Masters'],
      request: {
        params: idParamSchema,
        body: { content: { 'application/json': { schema: updateCustomerSchema } } },
      },
      responses: { 200: { description: 'Updated customer' }, 404: { description: 'Not found' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const hidePortalToken = !canActorViewPublicKhata({ actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'), permissions: c.get('permissions') });
      const customer = await updateCustomer(db, {
        ...body,
        organizationId: c.get('organizationId'),
        customerId: id,
        hidePortalToken,
      });

      return c.json({ ok: true, customer });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/masters/suppliers',
      tags: ['Masters'],
      request: { body: { content: { 'application/json': { schema: createSupplierSchema } } } },
      responses: { 201: { description: 'Created supplier' }, 400: { description: 'Validation error' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { supplier, replayed } = await createSupplier(db, {
        ...body,
        organizationId: c.get('organizationId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, supplier, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/masters/suppliers/{id}',
      tags: ['Masters'],
      request: {
        params: idParamSchema,
        body: { content: { 'application/json': { schema: updateSupplierSchema } } },
      },
      responses: { 200: { description: 'Updated supplier' }, 404: { description: 'Not found' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const supplier = await updateSupplier(db, {
        ...body,
        organizationId: c.get('organizationId'),
        supplierId: id,
      });

      return c.json({ ok: true, supplier });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/masters/products',
      tags: ['Masters'],
      request: { body: { content: { 'application/json': { schema: createProductSchema } } } },
      responses: { 201: { description: 'Created product' }, 400: { description: 'Validation error' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { product, replayed } = await createProduct(db, {
        ...body,
        organizationId: c.get('organizationId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, product, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/masters/products/{id}',
      tags: ['Masters'],
      request: {
        params: idParamSchema,
        body: { content: { 'application/json': { schema: updateProductSchema } } },
      },
      responses: { 200: { description: 'Updated product' }, 404: { description: 'Not found' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const product = await updateProduct(db, {
        ...body,
        organizationId: c.get('organizationId'),
        productId: id,
      });

      return c.json({ ok: true, product });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/masters/business-units',
      tags: ['Masters'],
      request: { body: { content: { 'application/json': { schema: createBusinessUnitSchema } } } },
      responses: { 201: { description: 'Created business unit' }, 400: { description: 'Validation error' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { businessUnit, replayed } = await createBusinessUnit(db, {
        ...body,
        organizationId: c.get('organizationId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, businessUnit, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/masters/business-units/{id}',
      tags: ['Masters'],
      request: {
        params: idParamSchema,
        body: { content: { 'application/json': { schema: updateBusinessUnitSchema } } },
      },
      responses: { 200: { description: 'Updated business unit' }, 404: { description: 'Not found' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const businessUnit = await updateBusinessUnit(db, {
        ...body,
        organizationId: c.get('organizationId'),
        unitId: id,
      });

      return c.json({ ok: true, businessUnit });
    }
  );

  return router;
}
