import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import {
  createBranchSchema,
  createCategorySchema,
  createChequeBookSchema,
  updateBranchSchema,
  updateCategorySchema,
  updateEmployeeSchema,
  updateTaxRateSchema,
  updateWarehouseSchema,
} from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import {
  createBranch,
  createCategory,
  createChequeBook,
  listBranches,
  listChequeBooks,
  updateBranch,
  updateCategory,
  updateEmployee,
  updateTaxRate,
  updateWarehouse,
} from './entity-crud.service.js';

const idParam = z.object({ id: z.string().uuid() });

export function createEntityCrudRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/masters/categories', requireRoles('owner', 'manager'));
  router.patch('/api/masters/categories/*', requireRoles('owner', 'manager'));
  router.post('/api/organization/branches', requireRoles('owner', 'manager'));
  router.patch('/api/organization/branches/*', requireRoles('owner', 'manager'));
  router.patch('/api/inventory/warehouses/*', requireRoles('owner', 'manager'));
  router.patch('/api/tax/rates/*', requireRoles('owner', 'manager'));
  router.post('/api/banking/cheque-books', requireRoles('owner', 'manager'));
  router.patch('/api/workforce/employees/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'post', path: '/api/masters/categories', tags: ['Masters'],
      request: { body: { content: { 'application/json': { schema: createCategorySchema } } } },
      responses: { 201: { description: 'Created product category' } },
    }),
    async (c) => c.json({ ok: true, ...(await createCategory(db, c.get('organizationId'), c.req.valid('json'))) }, 201)
  );

  router.openapi(
    createRoute({
      method: 'patch', path: '/api/masters/categories/{id}', tags: ['Masters'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateCategorySchema } } } },
      responses: { 200: { description: 'Updated product category' } },
    }),
    async (c) => c.json({ ok: true, ...(await updateCategory(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('json'))) })
  );

  router.openapi(
    createRoute({
      method: 'get', path: '/api/organization/branches', tags: ['Organization'],
      responses: { 200: { description: 'List organization branches' } },
    }),
    async (c) => c.json(await listBranches(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'post', path: '/api/organization/branches', tags: ['Organization'],
      request: { body: { content: { 'application/json': { schema: createBranchSchema } } } },
      responses: { 201: { description: 'Created organization branch' } },
    }),
    async (c) => c.json({ ok: true, ...(await createBranch(db, c.get('organizationId'), c.req.valid('json'))) }, 201)
  );

  router.openapi(
    createRoute({
      method: 'patch', path: '/api/organization/branches/{id}', tags: ['Organization'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateBranchSchema } } } },
      responses: { 200: { description: 'Updated organization branch' } },
    }),
    async (c) => c.json({ ok: true, ...(await updateBranch(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('json'))) })
  );

  router.openapi(
    createRoute({
      method: 'patch', path: '/api/inventory/warehouses/{id}', tags: ['Inventory & Warehouses'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateWarehouseSchema } } } },
      responses: { 200: { description: 'Updated warehouse' } },
    }),
    async (c) => c.json({ ok: true, ...(await updateWarehouse(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('json'))) })
  );

  router.openapi(
    createRoute({
      method: 'patch', path: '/api/tax/rates/{id}', tags: ['Tax & IRIS'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateTaxRateSchema } } } },
      responses: { 200: { description: 'Updated tax rate' } },
    }),
    async (c) => c.json({ ok: true, ...(await updateTaxRate(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('json'))) })
  );

  router.openapi(
    createRoute({
      method: 'get', path: '/api/banking/cheque-books', tags: ['Banking & PDC'],
      responses: { 200: { description: 'List bank cheque books' } },
    }),
    async (c) => c.json(await listChequeBooks(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'post', path: '/api/banking/cheque-books', tags: ['Banking & PDC'],
      request: { body: { content: { 'application/json': { schema: createChequeBookSchema } } } },
      responses: { 201: { description: 'Created bank cheque book' } },
    }),
    async (c) => c.json({ ok: true, ...(await createChequeBook(db, c.get('organizationId'), c.req.valid('json'))) }, 201)
  );

  router.openapi(
    createRoute({
      method: 'patch', path: '/api/workforce/employees/{id}', tags: ['Workforce & Commissions'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateEmployeeSchema } } } },
      responses: { 200: { description: 'Updated salesperson / employee' } },
    }),
    async (c) => c.json({ ok: true, ...(await updateEmployee(db, c.get('organizationId'), c.req.valid('param').id, c.req.valid('json'))) })
  );

  return router;
}
