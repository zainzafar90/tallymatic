import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  accrueCommissionSchema,
  createEmployeeSchema,
  createSalesTargetSchema,
  payCommissionSchema,
} from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { accrueSalesCommission, paySalesCommission } from './commission.service.js';
import { createEmployee, createSalesTarget } from './employee-target.service.js';
import { getWorkforceOverview } from './workforce.query.js';

const idParam = z.object({ id: z.string().uuid() });

export function createWorkforceRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/workforce/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/workforce/overview',
      tags: ['Workforce & Commissions'],
      responses: { 200: { description: 'Salespersons, targets attainment, and commission payouts' } },
    }),
    async (c) => c.json(await getWorkforceOverview(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/workforce/employees',
      tags: ['Workforce & Commissions'],
      request: { body: { content: { 'application/json': { schema: createEmployeeSchema } } } },
      responses: { 201: { description: 'Created employee / salesperson' } },
    }),
    async (c) => {
      const res = await createEmployee(db, {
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
      path: '/api/workforce/targets',
      tags: ['Workforce & Commissions'],
      request: { body: { content: { 'application/json': { schema: createSalesTargetSchema } } } },
      responses: { 201: { description: 'Created sales target' } },
    }),
    async (c) => {
      const res = await createSalesTarget(db, {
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
      path: '/api/workforce/commissions/accrue',
      tags: ['Workforce & Commissions'],
      request: { body: { content: { 'application/json': { schema: accrueCommissionSchema } } } },
      responses: { 201: { description: 'Accrued sales commission (JN)' } },
    }),
    async (c) => {
      const res = await accrueSalesCommission(db, {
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
      path: '/api/workforce/commissions/{id}/pay',
      tags: ['Workforce & Commissions'],
      request: { params: idParam, body: { content: { 'application/json': { schema: payCommissionSchema } } } },
      responses: { 200: { description: 'Paid accrued commission (EP)' } },
    }),
    async (c) => {
      const res = await paySalesCommission(db, {
        ...c.req.valid('json'),
        payoutId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  return router;
}
