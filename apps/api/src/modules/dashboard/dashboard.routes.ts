import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { dashboardPeriodSchema } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { getExecutiveDashboard } from './dashboard.query.js';

const dashboardQuery = z.object({
  role: z.enum(['executive', 'sales', 'treasury', 'inventory']).default('executive'),
  period: dashboardPeriodSchema,
  branchId: z.string().uuid().optional(),
  months: z.coerce.number().int().min(3).max(24).default(12),
});

export function createDashboardRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/dashboard/overview',
      tags: ['Dashboard'],
      request: { query: dashboardQuery },
      responses: { 200: { description: 'Live Executive & Role KPI Dashboard with aging rings and cashflow' } },
    }),
    async (c) => {
      const { role, period, months, branchId } = c.req.valid('query');
      const data = await getExecutiveDashboard(db, c.get('organizationId'), role, period, months, {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      }, branchId);

      return c.json(data);
    }
  );

  return router;
}
