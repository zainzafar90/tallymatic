import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { createBudgetSchema, createProjectSchema, updateProjectStatusSchema } from '@tezaccount/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { createBudget, createProject, updateProjectStatus } from './project-budget.service.js';
import { getProjectsBudgetsOverview } from './projects-budgets.query.js';

const idParam = z.object({ id: z.string().uuid() });

export function createProjectsBudgetsRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/projects-budgets/*', requireRoles('owner', 'manager'));
  router.patch('/api/projects-budgets/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/projects-budgets/overview',
      tags: ['Projects & Budgets'],
      responses: { 200: { description: 'Projects P&L and fiscal budget variance reports' } },
    }),
    async (c) =>
      c.json(
        await getProjectsBudgetsOverview(db, c.get('organizationId'), {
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
      path: '/api/projects-budgets/projects',
      tags: ['Projects & Budgets'],
      request: { body: { content: { 'application/json': { schema: createProjectSchema } } } },
      responses: { 201: { description: 'Created tracked project' } },
    }),
    async (c) => {
      const res = await createProject(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/projects-budgets/projects/{id}/status',
      tags: ['Projects & Budgets'],
      request: { params: idParam, body: { content: { 'application/json': { schema: updateProjectStatusSchema } } } },
      responses: { 200: { description: 'Updated project lifecycle status' } },
    }),
    async (c) => {
      const res = await updateProjectStatus(db, {
        ...c.req.valid('json'),
        projectId: c.req.valid('param').id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/projects-budgets/budgets',
      tags: ['Projects & Budgets'],
      request: { body: { content: { 'application/json': { schema: createBudgetSchema } } } },
      responses: { 201: { description: 'Created fiscal or project budget' } },
    }),
    async (c) => {
      const res = await createBudget(db, {
        ...c.req.valid('json'),
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  return router;
}
