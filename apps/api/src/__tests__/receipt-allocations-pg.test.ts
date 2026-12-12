import { and, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { receiptUnitAllocations, withTenantTx } from '@tezaccount/db';
import { db, shop, today } from './workflow-shop.fixture.js';

it.skipIf(!process.env.RUN_PG_TESTS)('records both amounts for a base-currency Sales Receipt at posting time', async () => {
  const { request, orgId, customerId, line } = await shop();
  const sale = await request('sales/invoices', { customerId, invoiceDate: today, lines: [line] });

  expect(sale.status).toBe(201);
  const { invoiceId } = await sale.json() as { invoiceId: string };
  const receipt = await request('sales/tranches', { customerId, amountMajor: '399.51', paymentDate: today, paymentMode: 'cash' });

  expect(receipt.status).toBe(201);
  const splits = await withTenantTx(db, orgId, tx => tx.select().from(receiptUnitAllocations).where(and(
    eq(receiptUnitAllocations.organizationId, orgId), eq(receiptUnitAllocations.documentId, invoiceId),
    eq(receiptUnitAllocations.settlementType, 'SR')
  )));

  expect(splits).toMatchObject([{ allocatedAmountMinor: 39951n, allocatedTxnMinor: 39951n, cashAmountMinor: 39951n }]);
});
