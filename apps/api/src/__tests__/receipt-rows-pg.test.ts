import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLogs, salesInvoices, salesReceipts, withTenantTx } from '@tezaccount/db';
import type { PostedReceiptRows } from '@tezaccount/shared';
import { createApp } from '../app.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const path = 'sales/tranches/batch';

describe.skipIf(!process.env.RUN_PG_TESTS)('Receipt by Rows', () => {
  it('requires receipt permission, a replay key and active Customers in the posting Organization', async () => {
    const { request, customerId, orgId } = await shop();
    const foreign = await shop();
    const restricted = createApp({
      db, adminDb: db, nodeEnv: 'test',
      resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'clerk', canOverrideWarranty: false,
        permissions: { tranche_receipts: ['view'] },
      }),
    });
    const rows = [{ customerId, amountMajor: '2' }];
    const command = { paymentDate: today, allowAdvance: true, rows };
    const denied = await restricted.request('/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(command),
    });

    expect(denied.status).toBe(403);
    expect((await request(path, command, '')).status).toBe(400);
    expect((await request(path, {
      ...command, rows: [...rows, { customerId: foreign.customerId, amountMajor: '1' }],
    })).status).toBe(404);
    expect(await withTenantTx(db, orgId, tx => tx.select().from(salesReceipts))).toEqual([]);
  });

  it('rolls back every row on a late failure and posts concurrent retries once with per-row tracing', async () => {
    const { request, orgId, customerId, line } = await shop();
    const sale = await request('sales/invoices', { customerId, invoiceDate: today, lines: [line] });
    const second = await request('masters/customers', { businessName: 'Customer Two', termDays: 30 });
    const { customer: { id } } = await second.json() as { customer: { id: string } };

    expect(sale.status, await sale.clone().text()).toBe(201);

    const rows = [
      { customerId, amountMajor: '999.99', reference: 'Counter' }, { customerId: id, amountMajor: '0.02', reference: 'Change', bankAccountCode: NOMINAL_CODES.CURRENT_BANK },
    ];
    const input = { rows, paymentDate: today, allowAdvance: false };
    const rejected = await request(path, input);

    expect(rejected.status).toBe(400);
    expect(await rejected.text()).toContain('Row 2');
    expect((await request(path, { ...input, rows: [...rows, { customerId, amountMajor: '1.001' }] })).status).toBe(400);
    await withTenantTx(db, orgId, async tx => {
      expect(await tx.select().from(salesReceipts)).toEqual([]);
      expect(await tx.select().from(salesInvoices)).toMatchObject([{ balanceDueMinor: 100000n }]);
    });

    const key = crypto.randomUUID();
    const command = { ...input, allowAdvance: true };
    const [first, retry] = await Promise.all([request(path, command, key), request(path, command, key)]);

    expect(first.status, await first.clone().text()).toBe(201);
    expect(retry.status).toBe(201);

    const result = await first.json() as PostedReceiptRows;

    expect(await retry.json()).toEqual(result);
    expect(result).toMatchObject({
      totalMinor: '100001', receipts: [
        { rowNo: 1, customerId, amountMinor: '99999', advanceMinor: '0' },
        { rowNo: 2, customerId: id, amountMinor: '2', advanceMinor: '2' },
      ],
    });
    expect((await request(path, input, key)).status).toBe(409);

    await withTenantTx(db, orgId, async tx => {
      const [batch] = await tx.select().from(auditLogs).where(eq(auditLogs.entityId, result.batchId));

      expect(batch?.diffJson).toMatchObject({ receipts: result.receipts });
      const posted = await tx.select().from(salesReceipts);

      expect(posted).toHaveLength(2);
      expect(posted.map(row => row.paymentMode).sort()).toEqual(['bank_transfer', 'cash']);
      expect(await tx.select().from(salesInvoices)).toMatchObject([{ balanceDueMinor: 1n }]);
    });
    await assertTenantInvariants(db, orgId, 'batch receipts');
  });
});
