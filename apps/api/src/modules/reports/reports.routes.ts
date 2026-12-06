import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { REPORT_ENGINES, TOTAL_REPORT_PRESETS } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';

export function createReportsRoutes() {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/reports/catalog',
      tags: ['Reports'],
      responses: {
        200: { description: 'Parameterized report catalog with upfront plan entitlement flags' },
      },
    }),
    (c) =>
      c.json({
        planCode: 'executive',
        totalEngines: REPORT_ENGINES.length,
        totalPresets: TOTAL_REPORT_PRESETS,
        engines: REPORT_ENGINES.map((engine) => ({ ...engine, entitled: true })),
      })
  );

  return router;
}
