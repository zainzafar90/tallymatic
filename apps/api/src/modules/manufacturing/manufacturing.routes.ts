import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  cancelLcSchema,
  createBomSchema,
  fundLcMarginSchema,
  openLcSchema,
  postLandedCostSchema,
  runAssemblyJobSchema,
  settleLcSchema,
  utilizeLcSchema,
} from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { runAssemblyJob } from './assembly-job.service.js';
import { createBom } from './bom.service.js';
import { postLandedCost } from './landed-cost.service.js';
import { cancelLc, settleLc, utilizeLc } from './lc-lifecycle.service.js';
import { fundLcMargin, openLetterOfCredit } from './lc.service.js';
import { getManufacturingOverview } from './manufacturing.query.js';

const idParam = z.object({ id: z.string().uuid() });

export function createManufacturingRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/manufacturing/boms', requireRoles('owner', 'manager'));
  router.post('/api/manufacturing/assembly-jobs', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/manufacturing/landed-costs', requireRoles('owner', 'manager'));
  router.post('/api/manufacturing/lcs', requireRoles('owner', 'manager'));
  router.post('/api/manufacturing/lcs/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/manufacturing/overview',
      tags: ['Manufacturing & Imports'],
      responses: { 200: { description: 'BOMs, assembly runs, landed costs, and Letters of Credit overview' } },
    }),
    async (c) =>
      c.json(
        await getManufacturingOverview(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/boms',
      tags: ['Manufacturing & Imports'],
      request: { body: { content: { 'application/json': { schema: createBomSchema } } } },
      responses: { 201: { description: 'Created Bill of Materials' } },
    }),
    async (c) => {
      const res = await createBom(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/assembly-jobs',
      tags: ['Manufacturing & Imports'],
      request: { body: { content: { 'application/json': { schema: runAssemblyJobSchema } } } },
      responses: { 201: { description: 'Posted BOM assembly production job (ASM)' } },
    }),
    async (c) => {
      const res = await runAssemblyJob(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actor: {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          isOrgAdmin: c.get('isOrgAdmin'),
          permissions: c.get('permissions'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
        },
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/landed-costs',
      tags: ['Manufacturing & Imports'],
      request: { body: { content: { 'application/json': { schema: postLandedCostSchema } } } },
      responses: { 201: { description: 'Allocated landed cost across cost layers (LND)' } },
    }),
    async (c) => {
      const res = await postLandedCost(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/lcs',
      tags: ['Manufacturing & Imports'],
      request: { body: { content: { 'application/json': { schema: openLcSchema } } } },
      responses: { 201: { description: 'Opened Letter of Credit (LC)' } },
    }),
    async (c) => {
      const res = await openLetterOfCredit(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/lcs/{id}/fund-margin',
      tags: ['Manufacturing & Imports'],
      request: { params: idParam, body: { content: { 'application/json': { schema: fundLcMarginSchema } } } },
      responses: { 200: { description: 'Funded LC margin deposit' } },
    }),
    async (c) => {
      const res = await fundLcMargin(db, {
        ...c.req.valid('json'),
        lcId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/lcs/{id}/utilize',
      tags: ['Manufacturing & Imports'],
      request: { params: idParam, body: { content: { 'application/json': { schema: utilizeLcSchema } } } },
      responses: { 200: { description: 'Utilized LC documents against import payable' } },
    }),
    async (c) => {
      const res = await utilizeLc(db, {
        ...c.req.valid('json'),
        lcId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/lcs/{id}/settle',
      tags: ['Manufacturing & Imports'],
      request: { params: idParam, body: { content: { 'application/json': { schema: settleLcSchema } } } },
      responses: { 200: { description: 'Settled LC at maturity with FX gain/loss' } },
    }),
    async (c) => {
      const res = await settleLc(db, {
        ...c.req.valid('json'),
        lcId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/manufacturing/lcs/{id}/cancel',
      tags: ['Manufacturing & Imports'],
      request: { params: idParam, body: { content: { 'application/json': { schema: cancelLcSchema } } } },
      responses: { 200: { description: 'Cancelled LC and refunded margin' } },
    }),
    async (c) => {
      const res = await cancelLc(db, {
        ...c.req.valid('json'),
        lcId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  return router;
}
