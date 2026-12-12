import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createPdcSchema,
  documentDraftPostingSchema,
  postBankTransferSchema,
  postCashVoucherSchema,
  postContraPaymentSchema,
  transitionPdcSchema,
} from '@tezaccount/shared';
import { assertActorPermission, assertPermissionOrRole, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { listActiveBankAccounts } from '../ledger/accounts.query.js';
import { getExpenseFormLookup } from './banking-expense-form.query.js';
import { getBankingOverview } from './banking.query.js';
import { postBankTransfer, postCashVoucher } from './cash-transfer.service.js';
import { postContraPayment } from './contra-payment.service.js';
import { createPdc, transitionPdc } from './pdc.service.js';

const pdcParamSchema = z.object({ id: z.string().uuid() });

export function createBankingRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/banking/pdcs', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/banking/vouchers', requireRoles('owner', 'manager', 'clerk'));
  router.post('/api/banking/transfers', requireRoles('owner', 'manager'));
  router.post('/api/banking/contra', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/accounts',
      tags: ['Banking & PDC'],
      responses: { 200: { description: 'Active bank & cash accounts with live balances' } },
    }),
    async (c) => {
      const perms = c.get('permissions');
      const role = c.get('actorRole');
      const canViewDetails =
        c.get('isOrgAdmin') === true ||
        (perms !== undefined ? Boolean(perms.bank_accounts?.includes('view')) : role === 'owner' || role === 'manager');

      return c.json(
        await listActiveBankAccounts(
          db,
          c.get('organizationId'),
          {
            actorId: c.get('actorId'),
            actorRole: role,
            hideCostAndMargin: c.get('hideCostAndMargin'),
            permissions: perms,
          },
          canViewDetails
        )
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/overview',
      tags: ['Banking & PDC'],
      responses: { 200: { description: 'Live cash/bank balances and post-dated cheques' } },
    }),
    async (c) => {
      assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'bank_accounts', 'view', 'owner', 'manager', 'clerk');
      const data = await getBankingOverview(db, c.get('organizationId'), {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      });

      return c.json(data);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/banking/expense-form',
      tags: ['Banking & PDC'],
      responses: { 200: { description: 'Payment and expense nominals for the quick expense form' } },
    }),
    async (c) => {
      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'expense_vouchers', 'add');

      return c.json(await getExpenseFormLookup(db, c.get('organizationId')));
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/banking/pdcs',
      tags: ['Banking & PDC'],
      request: { body: { content: { 'application/json': { schema: createPdcSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Recorded off-ledger post-dated cheque' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      const resource = body.direction === 'PDCR' ? 'pdc_receivable' : 'pdc_payable';

      assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), resource, 'add');

      if (body.draft) {
        assertActorPermission(c.get('permissions'), c.get('isOrgAdmin'), 'tranche_receipts', 'add');
      }

      const { pdc, replayed } = await createPdc(db, {
        ...body, organizationId: c.get('organizationId'), actorId: c.get('actorId'), idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, pdc, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/banking/pdcs/{id}/transition',
      tags: ['Banking & PDC'],
      request: {
        params: pdcParamSchema,
        body: { content: { 'application/json': { schema: transitionPdcSchema } } },
      },
      responses: { 200: { description: 'Transitioned PDC state (posts SR/VP only on CLEAR)' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const { pdc, replayed } = await transitionPdc(db, {
        ...body,
        pdcId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
        actorPermissions: c.get('permissions'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, pdc, replayed });
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/banking/transfers',
      tags: ['Banking & PDC'],
      request: { body: { content: { 'application/json': { schema: postBankTransferSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Posted inter-bank / cashbox transfer (TRI)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { transfer, replayed } = await postBankTransfer(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, transfer, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/banking/vouchers',
      tags: ['Banking & PDC'],
      request: { body: { content: { 'application/json': { schema: postCashVoucherSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Posted expense (EP) or other receipt (ER)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      assertActorPermission(
        c.get('permissions'),
        c.get('isOrgAdmin'),
        body.docType === 'ER' ? 'other_receipts' : 'expense_vouchers',
        'add'
      );
      const { voucher, replayed } = await postCashVoucher(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, voucher, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/banking/contra',
      tags: ['Banking & PDC'],
      request: { body: { content: { 'application/json': { schema: postContraPaymentSchema } } } },
      responses: { 201: { description: 'Posted AR <-> AP Contra Payment (CN)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { contra, replayed } = await postContraPayment(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, contra, replayed }, 201);
    }
  );

  return router;
}
