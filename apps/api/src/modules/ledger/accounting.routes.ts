import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import {
  createManualJournalSchema,
  reportQuerySchema,
  reverseJournalSchema,
} from '@tallymatic/shared';
import { requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { listJournalEntriesAndAccounts } from './accounting-journals.query.js';
import { getAccountingStatements } from './accounting.query.js';
import { postManualJournal, reverseJournalEntry } from './manual-journal.service.js';

const journalIdParam = z.object({ id: z.string().uuid() });

export function createAccountingRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/accounting/*', requireRoles('owner', 'manager'));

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

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/accounting/journals',
      tags: ['Accounting & Ledger'],
      responses: { 200: { description: 'Recent journal entries and active nominals' } },
    }),
    async (c) => {
      const data = await listJournalEntriesAndAccounts(db, c.get('organizationId'));

      return c.json(data);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/accounting/journals',
      tags: ['Accounting & Ledger'],
      request: { body: { content: { 'application/json': { schema: createManualJournalSchema } } } },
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
