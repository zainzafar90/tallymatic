import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { receiptUnitAllocations, supplierPayments, withTenantTx } from '@tezaccount/db';
import { bankAccountCode, settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Automatic allocation across settlement reversals', () => {
  it.each(['VP', 'SR', 'advance', 'PDCR', 'PDCP', 'FX VP'])('skips a fully reserved document for %s', async mode => {
    const { orgId, supplierId, customerId, past, middle, invoice, receipt, pay, reverse, post, line } = await settlementShop();
    const customer = mode === 'SR' || mode === 'PDCR' || mode === 'advance';
    const currency = mode === 'FX VP' ? { currencyCode: 'USD', exchangeRate: '280' } : {};
    const bill = async (billDate: string) => (await post<{ bill: { id: string } }>('purchases/bills', {
      ...currency, supplierId, billDate, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200' }],
    })).bill.id;
    const payment = { ...currency, supplierId, amountMajor: '100', paymentDate: middle, bankAccountCode };
    let target: string;

    if (customer) {
      await reverse(await receipt(await invoice(), '1000'), 'SR');
      target = (await post<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate: middle, lines: [line] })).invoiceId;
    } else {
      if (mode === 'FX VP') {
        const foreign = await post<{ payment: { id: string } }>('purchases/payments', {
          ...payment, billId: await bill(past), paymentDate: past, amountMajor: '200',
        });

        await reverse(foreign.payment.id, 'VP');
      } else {
        await reverse(await pay('2400'), 'VP');
      }

      target = await bill(middle);
    }

    let settlementId: string;

    if (mode === 'PDCR' || mode === 'PDCP') {
      const { pdc } = await post<{ pdc: { id: string } }>('banking/pdcs', {
        direction: mode, amountMajor: '100', bankAccountCode, partyId: customer ? customerId : supplierId,
        chequeDate: past, depositDate: past, issuingBankName: 'Bank', chequeNumber: 'BACKDATED',
      });
      const action = 'banking/pdcs/' + pdc.id + '/transition';

      await post(action, { event: 'PRESENT', actionDate: past });
      settlementId = (await post<{ pdc: { clearedSettlementId: string } }>(action, { event: 'CLEAR', actionDate: middle })).pdc.clearedSettlementId;
    } else if (mode === 'advance') {
      settlementId = await receipt(undefined, '100');
      await post('sales/receipts/' + settlementId + '/allocate', { allocationDate: middle });
    } else if (customer) {
      settlementId = (await post<{ receiptId: string }>('sales/tranches', {
        amountMajor: '100', customerId, paymentDate: middle, paymentMode: 'bank_transfer', bankAccountCode,
      })).receiptId;
    } else {
      settlementId = (await post<{ payment: { id: string } }>('purchases/payments', payment)).payment.id;
    }

    const allocations = await withTenantTx(db, orgId, tx => tx.select().from(receiptUnitAllocations)
      .where(eq(receiptUnitAllocations.settlementId, settlementId)));

    expect(allocations).toMatchObject([{ documentId: target, allocatedTxnMinor: 10000n }]);
    await assertTenantInvariants(db, orgId);
  });

  it('keeps only the excess over combined free balances as a Supplier advance', async () => {
    const { orgId, supplierId, line, middle, pay, reverse, post, snapshot } = await settlementShop();

    await reverse(await pay('2350.01'), 'VP');
    await post('purchases/bills', { supplierId, billDate: middle, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200' }] });
    const { payment } = await post<{ payment: { id: string } }>('purchases/payments', {
      supplierId, bankAccountCode, paymentDate: middle, amountMajor: '250',
    });
    const [result] = await withTenantTx(db, orgId, tx => tx.select().from(supplierPayments).where(eq(supplierPayments.id, payment.id)));

    expect(result?.unallocatedMinor).toBe(1n);
    expect((await snapshot()).bills.map(b => b.balanceDueMinor)).toEqual(expect.arrayContaining([235001n, 0n]));
    await assertTenantInvariants(db, orgId);
  });

  it.each(['SR', 'VP'])('applies only the available portion before the next %s document', async type => {
    const { orgId, supplierId, customerId, line, middle, invoice, billId, receipt, pay, reverse, post, snapshot } = await settlementShop();
    const payment = { amountMajor: '100', paymentDate: middle, bankAccountCode };

    if (type === 'SR') {
      const id = await invoice();

      await reverse(await receipt(id, '950.01'), 'SR');
      await post('sales/invoices', { customerId, invoiceDate: middle, lines: [line] });
      await post('sales/tranches', { ...payment, customerId, paymentMode: 'bank_transfer' });
      expect((await snapshot()).invoices.find(row => row.id === id)?.balanceDueMinor).toBe(95001n);
    } else {
      await reverse(await pay('2350.01'), 'VP');
      await post('purchases/bills', { supplierId, billDate: middle, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200' }] });
      await post('purchases/payments', { ...payment, supplierId });
      expect((await snapshot()).bills.find(row => row.id === billId)?.balanceDueMinor).toBe(235001n);
    }

    await assertTenantInvariants(db, orgId);
  });
});
