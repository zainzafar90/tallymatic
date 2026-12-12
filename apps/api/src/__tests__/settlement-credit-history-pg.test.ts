import { eq } from 'drizzle-orm';
import { describe, it } from 'vitest';
import { salesInvoiceLines, withTenantTx } from '@tezaccount/db';
import { reason, settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Other settlements of restored balances', () => {
  it.each(['Sales Credit', 'Claim', 'Contra Payment', 'Sales Credit offset'])('allows payment of the free balance before a later %s', async kind => {
    const { orgId, customerId, supplierId, invoice, receipt, reverse, line, past, middle, post } = await settlementShop();
    const invoiceId = await invoice();
    const credit = { invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 0.4 }] };

    await reverse(await receipt(invoiceId, '400'), 'SR', middle);

    if (kind === 'Sales Credit') {
      await post('sales/credits', credit);
    } else if (kind === 'Claim') {
      const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));

      await post('claims', {
        customerId, invoiceId, invoiceLineId: sold?.id, claimDate: today, qty: 1, approvedAmountMajor: '400', resolution: 'invoice_credit', reason,
      });
    } else if (kind === 'Contra Payment') {
      await post('banking/contra', { customerId, supplierId, invoiceId, contraDate: today, amountMajor: '400' });
    } else {
      const source = await invoice();

      await receipt(source, '1000');

      const note = await post<{ credit: { id: string } }>('sales/credits', {
        ...credit, invoiceId: source, refundMode: 'credit_khata',
      });

      await post('sales/credits/' + note.credit.id + '/offset', { offsetDate: today, targetInvoiceId: invoiceId, amountMajor: '400' });
    }

    await receipt(invoiceId, '600', past);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['Supplier Credit', 'Contra Payment', 'LC'])('allows payment of the available Supplier Bill balance before a later %s', async kind => {
    const { orgId, billId, customerId, supplierId, invoice, line, pay, reverse, middle, post, past } = await settlementShop();

    await reverse(await pay('200'), 'VP', middle);

    if (kind === 'Supplier Credit') {
      await post('purchases/credits', { supplierId, billId, creditDate: today, productId: line.productId, qty: 1, reason });
    } else if (kind === 'Contra Payment') {
      await post('banking/contra', { customerId, supplierId, invoiceId: await invoice(), contraDate: today, amountMajor: '200' });
    } else {
      const { lc } = await post<{ lc: { id: string } }>('manufacturing/lcs', {
        supplierId, linkedBillId: billId, lcNumber: 'LATE-LC', currencyCode: 'PKR', amountMajor: '200', exchangeRate: '1',
        openDate: past, maturityDate: today,
      });

      await post('manufacturing/lcs/' + lc.id + '/utilize', { date: today });
    }

    await pay('2200', past);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['Sales Credit', 'Invoice Credit Claim', 'Sales Credit offset'])('checks %s against a later Sales Receipt reversal', async kind => {
    const { orgId, customerId, invoice, receipt, reverse, line, past, post, request, checkDates } = await settlementShop();
    const invoiceId = await invoice();
    const credit = { invoiceId, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }] };

    await reverse(await receipt(invoiceId, '1000'), 'SR');

    if (kind === 'Sales Credit') {
      await checkDates(creditDate => request('sales/credits', { ...credit, creditDate }));
    } else if (kind === 'Invoice Credit Claim') {
      const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invoiceId)));

      await checkDates(claimDate => request('claims', {
        customerId, invoiceId, invoiceLineId: sold?.id, claimDate, qty: 1, resolution: 'invoice_credit', reason,
      }));
    } else {
      const source = await invoice();

      await receipt(source, '1000');

      const note = await post<{ credit: { id: string } }>('sales/credits', {
        ...credit, invoiceId: source, creditDate: past, refundMode: 'credit_khata',
      });

      await checkDates(offsetDate => request('sales/credits/' + note.credit.id + '/offset', {
        offsetDate, targetInvoiceId: invoiceId, amountMajor: '1000',
      }));
    }

    await assertTenantInvariants(db, orgId);
  });

  it('checks Supplier Credits against a later Supplier Payment reversal', async () => {
    const { orgId, billId, supplierId, line, pay, reverse, request, checkDates } = await settlementShop();

    await reverse(await pay('2400'), 'VP');
    await checkDates(creditDate => request('purchases/credits', {
      supplierId, billId, creditDate, productId: line.productId, qty: 1, reason,
    }));
    await assertTenantInvariants(db, orgId);
  });

  it.each(['SR', 'VP'])('checks Contra Payment against a later %s reversal', async type => {
    const { orgId, customerId, supplierId, billId, invoice, receipt, pay, reverse, request, checkDates } = await settlementShop();
    const invoiceId = await invoice();

    if (type === 'SR') {
      await reverse(await receipt(invoiceId, '1000'), 'SR');
    } else {
      await reverse(await pay('2400'), 'VP');
    }

    await checkDates(contraDate => request('banking/contra', { customerId, supplierId, invoiceId, billId, contraDate, amountMajor: '100' }));
    await assertTenantInvariants(db, orgId);
  });

  it('checks Letter of Credit utilization against a later Supplier Payment reversal', async () => {
    const { orgId, supplierId, billId, pay, reverse, request, post, past, checkDates } = await settlementShop();

    await reverse(await pay('2400'), 'VP');

    const { lc } = await post<{ lc: { id: string } }>('manufacturing/lcs', {
      supplierId, linkedBillId: billId, lcNumber: 'TEST-LC', currencyCode: 'PKR', amountMajor: '100', exchangeRate: '1',
      openDate: past, maturityDate: today,
    });

    await checkDates(date => request('manufacturing/lcs/' + lc.id + '/utilize', { date }));
    await assertTenantInvariants(db, orgId);
  });
});
