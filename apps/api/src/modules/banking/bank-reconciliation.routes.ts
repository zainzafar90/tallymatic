import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { createBankReconciliationSchema, isoDateSchema } from '@tezaccount/shared';
import { ForbiddenError } from '../../infra/errors.js';
import { assertPermissionOrRole, requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { getBankAccountLedger, getRecentBankActivity } from './bank-activity.query.js';
import { getBankReconciliationWorkspace, saveBankReconciliation } from './bank-reconciliation.service.js';

async function assertReconciliationCostAccess(db: TezAccountDb, orgId: string, actor: CostActorContext) {
  const hideCost = await withTenantTx(
    db,
    orgId,
    (tx) => isCostHiddenForActorTx(tx, orgId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin),
    { accessMode: 'read only' }
  );

  if (hideCost) {
    throw new ForbiddenError('Bank reconciliation is restricted by role or member cost policy');
  }
}

const accountParamSchema = z.object({ id: z.string().uuid() });
const ledgerQuerySchema = z.object({
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});
const reconcileQuerySchema = z.object({
  asOfDate: isoDateSchema.optional(),
});

export function createBankReconciliationRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/banking/reconciliations', requireRoles('owner', 'manager'), requirePermission('bank_reconciliation', 'add'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/activity',
      tags: ['Banking & PDC'],
      responses: { 200: { description: 'Recent bank and cash account transactions' } },
    }),
    async (c) => {
      assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'bank_accounts', 'view', 'owner', 'manager', 'clerk');

      return c.json(await getRecentBankActivity(db, c.get('organizationId'), {
        actorId: c.get('actorId'), actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
      }));
    }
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
      assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'bank_accounts', 'view', 'owner', 'manager', 'clerk');
      const { id } = c.req.valid('param');
      const { fromDate, toDate, limit, offset } = c.req.valid('query');

      return c.json(await getBankAccountLedger(db, {
        limit,
        offset,
        organizationId: c.get('organizationId'),
        bankAccountId: id,
        fromDate,
        toDate,
        actor: {
          actorId: c.get('actorId'), actorRole: c.get('actorRole'),
          hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
        },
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
      assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'bank_reconciliation', 'view', 'owner', 'manager');
      const orgId = c.get('organizationId');

      await assertReconciliationCostAccess(db, orgId, {
        actorId: c.get('actorId'), actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
      });
      const { id } = c.req.valid('param');
      const { asOfDate } = c.req.valid('query');

      return c.json(await getBankReconciliationWorkspace(db, {
        organizationId: orgId,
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
      const orgId = c.get('organizationId');

      await assertReconciliationCostAccess(db, orgId, {
        actorId: c.get('actorId'), actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'), permissions: c.get('permissions'),
      });
      const body = c.req.valid('json');
      const { reconciliation, replayed } = await saveBankReconciliation(db, {
        ...body,
        organizationId: orgId,
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, reconciliation, replayed }, 201);
    }
  );

  return router;
}
