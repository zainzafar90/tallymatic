import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { exportReportSchema, runReportSchema } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { executeReportEngine, exportReportFile, getEntitledReportCatalog } from './report-runner.service.js';

export function createReportsRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/reports/catalog',
      tags: ['Reports'],
      responses: {
        200: { description: 'Parameterized report catalog with live plan entitlements' },
      },
    }),
    async (c) => {
      const catalog = await getEntitledReportCatalog(db, c.get('organizationId'));

      return c.json(catalog);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/reports/run',
      tags: ['Reports'],
      request: { body: { content: { 'application/json': { schema: runReportSchema } } } },
      responses: {
        200: { description: 'Executed parameterized SQL report engine' },
        403: { description: 'Plan upgrade required' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const report = await executeReportEngine(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorRole: c.get('actorRole'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
        actorId: c.get('actorId'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        actorPermissions: c.get('permissions'),
      });

      return c.json({ ok: true, report });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/reports/export',
      tags: ['Reports'],
      request: { body: { content: { 'application/json': { schema: exportReportSchema } } } },
      responses: {
        200: { description: 'Strict-verified XLSX or formula-safe CSV file download' },
      },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const file = await exportReportFile(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorRole: c.get('actorRole'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
        actorId: c.get('actorId'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        actorPermissions: c.get('permissions'),
      });

      return new Response(new Uint8Array(file.body), {
        status: 200,
        headers: {
          'Content-Type': file.contentType,
          'Content-Disposition': `attachment; filename="${file.filename}"`,
        },
      });
    }
  );

  return router;
}
