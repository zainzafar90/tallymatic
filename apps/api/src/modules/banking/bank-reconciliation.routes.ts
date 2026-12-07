import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { createBankReconciliationSchema, isoDateSchema } from '@tallymatic/shared';
import { requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { getBankAccountLedger, getRecentBankActivity } from './bank-activity.query.js';
import { getBankReconciliationWorkspace, saveBankReconciliation } from './bank-reconciliation.service.js';

const accountParamSchema = z.object({ id: z.string().uuid() });
const ledgerQuerySchema = z.object({
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
});
const reconcileQuerySchema = z.object({
  asOfDate: isoDateSchema.optional(),
});

export function createBankReconciliationRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/banking/reconciliations', requireRoles('owner', 'manager'), requirePermission('bank_reconciliation', 'add'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/activity',
      tags: ['Banking & PDC'],
      responses: { 200: { description: 'Recent bank and cash account transactions' } },
    }),
    async (c) => c.json(await getRecentBankActivity(db, c.get('organizationId')))
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/accounts/{id}/ledger',
      tags: ['Banking & PDC'],
      request: { params: accountParamSchema, query: ledgerQuerySchema },
      responses: { 200: { description: 'Chronological bank or cash account statement' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { fromDate, toDate } = c.req.valid('query');

      return c.json(await getBankAccountLedger(db, {
        organizationId: c.get('organizationId'),
        bankAccountId: id,
        fromDate,
        toDate,
      }));
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/accounts/{id}/reconciliation',
      tags: ['Banking & PDC'],
      request: { params: accountParamSchema, query: reconcileQuerySchema },
      responses: { 200: { description: 'Bank statement reconciliation workspace' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const { asOfDate } = c.req.valid('query');

      return c.json(await getBankReconciliationWorkspace(db, {
        organizationId: c.get('organizationId'),
        bankAccountId: id,
        asOfDate,
      }));
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/banking/reconciliations',
      tags: ['Banking & PDC'],
      request: { body: { content: { 'application/json': { schema: createBankReconciliationSchema } } } },
      responses: { 201: { description: 'Saved bank statement reconciliation' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { reconciliation, replayed } = await saveBankReconciliation(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, reconciliation, replayed }, 201);
    }
  );

  return router;
}
