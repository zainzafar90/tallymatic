import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import {
  createAccountSchema,
  createManualJournalSchema, documentDraftPostingSchema,
  reportQuerySchema,
  reverseJournalSchema,
  updateAccountSchema,
} from '@tezaccount/shared';
import { requirePermission, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { parseListPageQuery, resolvePage } from '../../infra/pagination.helper.js';
import { getJournalEntryDetail } from './journal-detail.query.js';
import { listJournalEntriesAndAccounts } from './accounting-journals.query.js';
import { getAccountingStatements } from './accounting.query.js';
import { listChartOfAccounts } from './accounts.query.js';
import { createAccount, updateAccount } from './accounts.service.js';
import { postManualJournal, reverseJournalEntry } from './manual-journal.service.js';

const journalIdParam = z.object({ id: z.string().uuid() });

export function createAccountingRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/accounting/*', requireRoles('owner', 'manager'));
  router.post('/api/accounting/journals', requirePermission('manual_journals', 'add'));
  router.post('/api/accounting/journals/:id/reverse', requirePermission('journal_reversals', 'add'));
  router.patch('/api/accounting/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({ method: 'get', path: '/api/accounting/accounts', tags: ['Accounting & Ledger'], responses: { 200: { description: 'Chart of Accounts with sections and live balances' } } }),
    async (c) =>
      c.json(
        await listChartOfAccounts(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          isOrgAdmin: c.get('isOrgAdmin'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      )
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/accounting/accounts',
      tags: ['Accounting & Ledger'],
      request: { body: { required: true, content: { 'application/json': { schema: createAccountSchema } } } },
      responses: { 201: { description: 'Created COA or Bank/Cash account with optional opening balance' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const data = await createAccount(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
        actorPermissions: c.get('permissions'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, ...data }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'patch',
      path: '/api/accounting/accounts/{id}',
      tags: ['Accounting & Ledger'],
      request: {
        params: journalIdParam,
        body: { required: true, content: { 'application/json': { schema: updateAccountSchema } } },
      },
      responses: { 200: { description: 'Updated COA or Bank/Cash account' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const data = await updateAccount(db, {
        ...body,
        accountId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        actorIsOrgAdmin: c.get('isOrgAdmin'),
        actorPermissions: c.get('permissions'),
      });

      return c.json({ ok: true, ...data });
    }
  );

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
      const nominalPage = resolvePage(parseListPageQuery({ limit: c.req.query('limit'), offset: c.req.query('offset') }), 60);
      const statements = await getAccountingStatements(
        db,
        c.get('organizationId'),
        q.basis,
        q.businessUnitId || undefined,
        { fromDate: q.fromDate || undefined, toDate: q.toDate || undefined },
        {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          isOrgAdmin: c.get('isOrgAdmin'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        },
        { limit: nominalPage.limit, offset: nominalPage.offset }
      );

      return c.json(statements);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/accounting/journals',
      tags: ['Accounting & Ledger'],
      responses: { 200: { description: 'Recent journal entries and active nominals' } },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());
      const data = await listJournalEntriesAndAccounts(db, c.get('organizationId'), {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      }, { ...resolvePage(page), q: page.q, dateFrom: page.dateFrom, dateTo: page.dateTo });

      return c.json(data);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/accounting/journals/{id}',
      tags: ['Accounting & Ledger'],
      request: { params: journalIdParam },
      responses: { 200: { description: 'Full journal entry detail with debit and credit lines' } },
    }),
    async (c) => c.json(await getJournalEntryDetail(db, c.get('organizationId'), c.req.valid('param').id, {
      actorId: c.get('actorId'),
      actorRole: c.get('actorRole'),
      isOrgAdmin: c.get('isOrgAdmin'),
      hideCostAndMargin: c.get('hideCostAndMargin'),
      permissions: c.get('permissions'),
    }))
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/accounting/journals',
      tags: ['Accounting & Ledger'],
      request: { body: { content: { 'application/json': { schema: createManualJournalSchema.and(documentDraftPostingSchema) } } } },
      responses: { 201: { description: 'Posted balanced manual journal voucher (JN)' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const { journal, replayed } = await postManualJournal(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, journal, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/accounting/journals/{id}/reverse',
      tags: ['Accounting & Ledger'],
      request: {
        params: journalIdParam,
        body: { content: { 'application/json': { schema: reverseJournalSchema } } },
      },
      responses: { 201: { description: 'Posted reversing entry and transitioned original to reversed' } },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const { reversal, replayed } = await reverseJournalEntry(db, {
        ...body,
        journalId: id,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, reversal, replayed }, 201);
    }
  );

  return router;
}
