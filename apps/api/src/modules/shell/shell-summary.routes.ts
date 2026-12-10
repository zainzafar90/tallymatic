import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import { branches, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';

export function createShellSummaryRoutes(db: TezAccountDb) {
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
      const summary = await withTenantTx(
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

          const atRisk = (res.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0;
          const branchRows = await tx
            .select({ id: branches.id, code: branches.code, name: branches.name, address: branches.address, phone: branches.phone, isDefault: branches.isDefault })
            .from(branches)
            .where(and(eq(branches.organizationId, organizationId), eq(branches.status, 'active')))
            .orderBy(desc(branches.isDefault), asc(branches.name));

          return {
            atRisk,
            branchList: branchRows.map((b) => ({ id: b.id, code: b.code, name: b.name, address: b.address, phone: b.phone, isDefault: b.isDefault })),
          };
        },
        { accessMode: 'read only' }
      );

      return c.json({ atRiskLots: summary.atRisk, branches: summary.branchList });
    }
  );

  return router;
}
