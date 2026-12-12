import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, interUnitClearingEntries, journalLines, receiptUnitAllocations, salesReceipts, supplierPayments, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { bankAccountCode, settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, today } from './workflow-shop.fixture.js';

const examples = [
  ['500', 50000n, 5000n],
  ['60', 6000n, 600n],
  ['500.05', 50005n, 5001n],
  ['1000', 100000n, 10000n],
] as const;

describe.skipIf(!process.env.RUN_PG_TESTS)('Settlement WHT with an advance', () => {
  describe.each(['SR', 'VP'])('%s', type => {
    it.each(examples)('splits 100 WHT between a %s document and the remaining advance', async (price, gross, wht) => {
      const { orgId, supplierId, customerId, post, line, past } = await settlementShop();
      const customer = type === 'SR';
      const payment = { paymentDate: past, bankAccountCode, paymentMode: 'bank_transfer', amountMajor: '900', whtMajor: '100' };
      const settlement = customer ? salesReceipts : supplierPayments;
      const whtCode = customer ? codes.CUSTOMER_WHT : codes.WHT_DEDUCTIONS;
      const unitCash = gross - wht;
      let id: string;

      if (customer) {
        const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
          customerId, invoiceDate: past, lines: [{ ...line, unitPriceMajor: price }],
        });

        id = (await post<{ receiptId: string }>('sales/tranches', { ...payment, customerId, invoiceId })).receiptId;
      } else {
        const { bill } = await post<{ bill: { id: string } }>('purchases/bills', {
          supplierId, billDate: past, lines: [{ productId: line.productId, qty: 1, unitCostMajor: price }],
        });

        id = (await post<{ payment: { id: string } }>('purchases/payments', { ...payment, supplierId, billId: bill.id })).payment.id;
      }

      const [header] = await withTenantTx(db, orgId, tx => tx.select({
        journal: settlement.journalEntryId, advance: settlement.unallocatedMinor, wht: settlement.whtAmountMinor, cash: settlement.cashAmountMinor,
      }).from(settlement).where(eq(settlement.id, id)));

      if (!header?.journal) {
        throw new Error('Missing settlement journal');
      }

      const journalId = header.journal;
      const lines = await withTenantTx(db, orgId, tx => tx.select({
        code: accounts.code, unit: journalLines.businessUnitId, dr: journalLines.debitBaseMinor, cr: journalLines.creditBaseMinor,
      }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(journalLines.journalEntryId, journalId)));
      const total = (code: string, allocated: boolean) => lines.filter(l => l.code === code && Boolean(l.unit) === allocated)
        .reduce((sum, l) => sum + (customer ? l.dr - l.cr : l.cr - l.dr), 0n);
      const allocations = () => withTenantTx(db, orgId, tx => tx.select().from(receiptUnitAllocations).where(eq(receiptUnitAllocations.settlementId, id)));
      const clearing = await withTenantTx(db, orgId, tx => tx.select().from(interUnitClearingEntries)
        .where(eq(interUnitClearingEntries.journalEntryId, journalId)));

      expect(header).toMatchObject({ advance: 100000n - gross, wht: 10000n, cash: 90000n });
      expect.soft(total(whtCode, true)).toBe(wht);
      expect.soft(total(whtCode, false)).toBe(10000n - wht);
      expect.soft(total(bankAccountCode, false)).toBe(90000n);
      expect.soft(total(codes.INTER_UNIT_CLEARING, true)).toBe(unitCash);
      expect.soft(total(codes.INTER_UNIT_CLEARING, false)).toBe(-unitCash);
      expect.soft(clearing).toMatchObject([{ amountMinor: unitCash }]);
      expect.soft(await allocations()).toMatchObject([{ allocatedAmountMinor: gross, cashAmountMinor: unitCash }]);

      if (customer && price === '500') {
        const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate: today, lines: [line] });

        for (const amountMajor of ['200', '300']) {
          await post('sales/receipts/' + id + '/allocate', { allocationDate: today, invoiceAllocations: [{ invoiceId, amountMajor }] });
        }

        const cash = (await allocations()).map(row => row.cashAmountMinor);
        const whtLines = await withTenantTx(db, orgId, tx => tx.select({
          unit: journalLines.businessUnitId, dr: journalLines.debitBaseMinor, cr: journalLines.creditBaseMinor,
        }).from(journalLines).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(eq(accounts.code, whtCode)));

        expect(cash).toEqual(expect.arrayContaining([45000n, 18000n, 27000n]));
        expect(cash.reduce<bigint>((sum, amount) => sum + (amount ?? 0n), 0n)).toBe(90000n);
        expect(whtLines.filter(row => row.unit).map(row => row.dr)).toEqual(expect.arrayContaining([5000n, 2000n, 3000n]));
        expect(whtLines.filter(row => !row.unit).reduce((sum, row) => sum + row.dr - row.cr, 0n)).toBe(0n);
        expect(whtLines.reduce((sum, row) => sum + row.dr - row.cr, 0n)).toBe(10000n);
      }

      await assertTenantInvariants(db, orgId);
    });
  });
});
