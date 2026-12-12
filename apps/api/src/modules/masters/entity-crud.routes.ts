import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createBranchSchema,
  createCategorySchema,
  createChequeBookSchema,
  splitFlatCategoriesSchema,
  updateBranchSchema,
  updateCategorySchema,
  updateEmployeeSchema,
  updateTaxRateSchema,
  updateWarehouseSchema,
} from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import {
  applyFlatCategorySplits,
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
import { listCategoryOptions } from './masters.query.js';
import { searchMastersEntity } from './masters-search.query.js';

const idParam = z.object({ id: z.string().uuid() });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mastersSearchQuery = z.object({
  type: z.enum(['products', 'customers', 'suppliers']),
  q: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  inStock: z.enum(['0', '1', 'true', 'false']).optional(),
  includeInactive: z.enum(['0', '1', 'true', 'false']).optional(),
  categoryId: z
    .string()
    .max(2200)
    .refine((val) => val.split(',').every((s) => UUID_RE.test(s.trim())), 'categoryId must be a comma-separated list of valid UUIDs')
    .optional(),
  ids: z
    .string()
    .max(2200)
    .refine(
      (val) => val.split(',').every((s) => UUID_RE.test(s.trim())),
      'ids must be a comma-separated list of valid UUIDs'
    )
    .optional(),
});

export function createEntityCrudRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/masters/categories', requireRoles('owner', 'manager'));
  router.post('/api/masters/categories/*', requireRoles('owner', 'manager'));
  router.patch('/api/masters/categories/*', requireRoles('owner', 'manager'));
  router.post('/api/organization/branches', requireRoles('owner', 'manager'));
  router.patch('/api/organization/branches/*', requireRoles('owner', 'manager'));
  router.patch('/api/inventory/warehouses/*', requireRoles('owner', 'manager'));
  router.patch('/api/tax/rates/*', requireRoles('owner', 'manager'));
  router.post('/api/banking/cheque-books', requireRoles('owner', 'manager'));
  router.patch('/api/workforce/employees/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get', path: '/api/masters/search', tags: ['Masters'],
      request: { query: mastersSearchQuery },
      responses: { 200: { description: 'Trigram-indexed server search for products, customers, or suppliers' } },
    }),
    async (c) => {
      const q = c.req.valid('query');
      const ids = q.ids
        ? q.ids.split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)).slice(0, 50)
        : undefined;

      return c.json(
        await searchMastersEntity(
          db,
          c.get('organizationId'),
          {
            type: q.type,
            q: q.q,
            limit: q.limit,
            offset: q.offset,
            inStock: q.inStock === '1' || q.inStock === 'true',
            includeInactive: q.includeInactive === '1' || q.includeInactive === 'true',
            categoryIds: q.categoryId ? q.categoryId.split(',').map((s) => s.trim()).slice(0, 50) : undefined,
            ids: ids && ids.length > 0 ? ids : undefined,
          },
          {
            actorId: c.get('actorId'), actorRole: c.get('actorRole'), isOrgAdmin: c.get('isOrgAdmin'),
            hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
          }
        )
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'get', path: '/api/masters/categories', tags: ['Masters'],
      responses: { 200: { description: 'Product category names and hierarchy for selection' } },
    }),
    async (c) => c.json(await listCategoryOptions(db, c.get('organizationId'), c.var))
  );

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
      method: 'post', path: '/api/masters/categories/split-flat', tags: ['Masters'],
      request: { body: { content: { 'application/json': { schema: splitFlatCategoriesSchema } } } },
      responses: { 200: { description: 'Split selected flat Octal-style categories into parent-child hierarchy' } },
    }),
    async (c) => c.json({ ok: true, ...(await applyFlatCategorySplits(db, c.get('organizationId'), c.req.valid('json'))) })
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
