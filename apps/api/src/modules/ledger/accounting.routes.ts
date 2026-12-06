import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { reportQuerySchema } from '@tallymatic/shared';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { getAccountingStatements } from './accounting.query.js';

export function createAccountingRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/accounting/statements',
      tags: ['Accounting & Ledger'],
      request: { query: reportQuerySchema },
      responses: {
        200: { description: 'Balanced Trial Balance, P&L (Accrual or Cash), Nominal Activities & Clearings' },
      },
    }),
    async (c) => {
      const q = c.req.valid('query');
      const statements = await getAccountingStatements(
        db,
        c.get('organizationId'),
        q.basis,
        q.businessUnitId || undefined,
        { fromDate: q.fromDate || undefined, toDate: q.toDate || undefined }
      );

      return c.json(statements);
    }
  );

  return router;
}
