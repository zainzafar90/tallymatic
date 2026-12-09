import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { sql } from 'drizzle-orm';
import { addDaysIso } from '@tallymatic/accounting-core';
import { withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';

export function createShellSummaryRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/shell/summary',
      tags: ['Session'],
      responses: { 200: { description: 'Tiny counts for the app shell sidebar badges' } },
    }),
    async (c) => {
      const organizationId = c.get('organizationId');
      const cutoff30 = addDaysIso(todayIsoDate(), 30);
      const atRiskLots = await withTenantTx(
        db,
        organizationId,
        async (tx) => {
          const res = await tx.execute(sql`
            SELECT COUNT(*)::int AS cnt FROM stock_lots l INNER JOIN warehouses w ON w.id = l.warehouse_id
            WHERE l.organization_id = ${organizationId} AND w.organization_id = ${organizationId}
              AND l.qty_remaining_base > 0 AND w.warehouse_type <> 'quarantine_claim'
              AND ((l.supplier_warranty_until IS NOT NULL AND l.supplier_warranty_until <= ${cutoff30})
                OR (l.shelf_expiry_date IS NOT NULL AND l.shelf_expiry_date <= ${cutoff30}))
          `);

          return (res.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0;
        },
        { accessMode: 'read only' }
      );

      return c.json({ atRiskLots });
    }
  );

  return router;
}
