import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createRecurringTemplateSchema,
  executeRecurringSchema,
  updateRecurringStatusSchema,
} from '@tezaccount/shared';
import { hasActorPermission, requireAnyPermission, requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { executeRecurringTemplate, runDueRecurringForOrg } from './recurring-executor.service.js';
import { createRecurringTemplate, updateRecurringTemplateStatus } from './recurring-template.service.js';
import { getRecurringHistory } from './recurring-history.query.js';
import { getRecurringOverview } from './recurring.query.js';

const idParam = z.object({ id: z.string().uuid() });

export function createRecurringRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/recurring/overview', requireAnyPermission(['recurring_templates', 'missed_recurrence'], 'view'));
  router.get('/api/recurring/history', requirePermission('missed_recurrence', 'view'));
  router.post('/api/recurring/*', requireRoles('owner', 'manager'));
  router.patch('/api/recurring/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/recurring/overview',
      tags: ['Recurring Transactions'],
      responses: { 200: { description: 'Recurring templates, missed recurrence queue, and execution history' } },
    }),
    async (c) => c.json(await getRecurringOverview(db, c.get('organizationId'), {
      templates: hasActorPermission(c.var, 'recurring_templates', 'view'),
      missed: hasActorPermission(c.var, 'missed_recurrence', 'view'),
    }))
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/recurring/history',
      tags: ['Recurring Transactions'],
      request: { query: z.object({
        limit: z.coerce.number().int().min(1).max(100).default(25),
        offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
        q: z.string().trim().max(160).optional(),
        status: z.enum(['posted', 'draft_created']).optional(),
      }).strict() },
      responses: { 200: { description: 'Execution records in this Organization' } },
    }),
    async c => c.json(await getRecurringHistory(db, c.get('organizationId'), c.req.valid('query')))
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/recurring/templates',
      tags: ['Recurring Transactions'],
      request: { body: { content: { 'application/json': { schema: createRecurringTemplateSchema } } } },
      responses: { 201: { description: 'Created recurring voucher template' } },
    }),
    async (c) => {
      const res = await createRecurringTemplate(db, {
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
      path: '/api/recurring/templates/{id}/execute',
      tags: ['Recurring Transactions'],
      request: { params: idParam, body: { content: { 'application/json': { schema: executeRecurringSchema } } } },
      responses: { 201: { description: 'Executed recurring template for scheduled date' } },
    }),
    async (c) => {
      const res = await executeRecurringTemplate(db, {
        organizationId: c.get('organizationId'),
        templateId: c.req.valid('param').id,
        scheduledDate: c.req.valid('json').scheduledDate,
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/recurring/run-due',
      tags: ['Recurring Transactions'],
      request: { body: { content: { 'application/json': { schema: executeRecurringSchema } } } },
      responses: { 200: { description: 'Executed all due and missed recurring templates for org' } },
    }),
    async (c) => {
      const res = await runDueRecurringForOrg(db, c.get('organizationId'), c.req.valid('json').asOfDate, c.get('actorId'));

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/recurring/templates/{id}/status',
      tags: ['Recurring Transactions'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateRecurringStatusSchema } } } },
      responses: { 200: { description: 'Updated recurring template status' } },
    }),
    async (c) => {
      const res = await updateRecurringTemplateStatus(db, {
        ...c.req.valid('json'),
        templateId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  return router;
}
