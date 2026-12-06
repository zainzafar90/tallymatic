import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { getExecutiveDashboard } from './dashboard.query.js';

const dashboardQuery = z.object({
  role: z.enum(['executive', 'sales', 'treasury', 'inventory']).default('executive'),
});

export function createDashboardRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/dashboard/overview',
      tags: ['Dashboard'],
      request: { query: dashboardQuery },
      responses: { 200: { description: 'Live Executive & Role KPI Dashboard' } },
    }),
    async (c) => {
      const { role } = c.req.valid('query');
      const data = await getExecutiveDashboard(db, c.get('organizationId'), role);

      return c.json(data);
    }
  );

  return router;
}
