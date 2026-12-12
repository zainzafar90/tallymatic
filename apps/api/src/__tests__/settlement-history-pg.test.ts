import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { salesInvoiceLines, salesReceipts, supplierPayments, withTenantTx } from '@tezaccount/db';
import { bankAccountCode, reason, settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Settlement reversal dates', () => {
  it.each(['SR', 'VP'])('prevents a document void before its %s reversal', async type => {
    const { orgId, invoice, billId, receipt, pay, reverse, request, checkDates } = await settlementShop();
    const isSale = type === 'SR';
    const id = isSale ? await invoice() : billId;
    const path = (isSale ? 'sales/invoices/' : 'purchases/bills/') + id + '/void';

    if (isSale) {
      await reverse(await receipt(id, '1000'), 'SR');
    } else {
      await reverse(await pay('2400'), 'VP');
    }

    await checkDates(voidDate => request(path, { voidDate, reason }), 'VOID_BEFORE_SETTLEMENT_REVERSAL');
    await assertTenantInvariants(db, orgId);
  });

  it.each(['automatic', 'explicit', 'PDCP'])('checks the remaining balance for %s Supplier Payment', async mode => {
    const { orgId, supplierId, billId, request, post, checkCheque, pay, reverse, middle, checkDates, snapshot } = await settlementShop();

    await reverse(await pay('2000.01'), 'VP');
    await pay('399.99', middle);

    if (mode === 'explicit') {
      await checkDates(paymentDate => request('purchases/payments', {
        supplierId, billId, amountMajor: '2000.01', paymentDate, bankAccountCode,
      }));
    } else {
      const id = mode === 'PDCP'
        ? await checkCheque('PDCP', '2000.01')
        : (await post<{ payment: { id: string } }>('purchases/payments', {
            supplierId, amountMajor: '2000.01', paymentDate: middle, bankAccountCode,
          })).payment.id;
      const [advance] = await withTenantTx(db, orgId, tx => tx.select().from(supplierPayments).where(eq(supplierPayments.id, id)));

      expect(advance?.unallocatedMinor).toBe(200001n);
      expect((await snapshot()).bills[0]?.balanceDueMinor).toBe(200001n);
      await pay('2000.01', today);
    }

    expect((await snapshot()).bills[0]?.balanceDueMinor).toBe(0n);
    await assertTenantInvariants(db, orgId);
  });

  it.each(['automatic', 'explicit', 'PDCR', 'advance'])('checks %s Sales Receipts against later reversals', async mode => {
    const { orgId, customerId, invoice, receipt, reverse, middle, request, post, checkCheque, checkDates, snapshot } = await settlementShop();
    const invoiceId = await invoice();

    await reverse(await receipt(invoiceId, '800.01'), 'SR');
    await receipt(invoiceId, '199.99', middle);

    if (mode === 'advance') {
      const id = await receipt(undefined, '800.01');

      await checkDates(allocationDate => request('sales/receipts/' + id + '/allocate', {
        allocationDate, invoiceAllocations: [{ invoiceId, amountMajor: '800.01' }],
      }));
    } else if (mode === 'explicit') {
      await checkDates(paymentDate => request('sales/tranches', {
        customerId, invoiceId, amountMajor: '800.01', paymentMode: 'bank_transfer', paymentDate, bankAccountCode,
      }));
    } else {
      const id = mode === 'PDCR'
        ? await checkCheque('PDCR', '800.01')
        : (await post<{ receiptId: string }>('sales/tranches', {
            customerId, amountMajor: '800.01', paymentMode: 'bank_transfer', paymentDate: middle, bankAccountCode,
          })).receiptId;
      const [advance] = await withTenantTx(db, orgId, tx => tx.select().from(salesReceipts).where(eq(salesReceipts.id, id)));

      expect(advance?.unallocatedMinor).toBe(80001n);
      expect((await snapshot()).invoices[0]?.balanceDueMinor).toBe(80001n);
      await receipt(invoiceId, '800.01', today);
    }

    expect((await snapshot()).invoices[0]?.balanceDueMinor).toBe(0n);
    await assertTenantInvariants(db, orgId);
  });

  it('nets non-overlapping advances from their allocation dates and permits the exact free balance', async () => {
    const { orgId, invoice, receipt, reverse, post, past, middle, snapshot } = await settlementShop();
    const invoiceId = await invoice();
    const advance = await receipt(undefined, '600');

    await reverse(await receipt(invoiceId, '600'), 'SR', middle);
    await post('sales/receipts/' + advance + '/allocate', { allocationDate: middle });
    await receipt(invoiceId, '400', past);
    expect((await snapshot()).invoices[0]?.balanceDueMinor).toBe(0n);
    await assertTenantInvariants(db, orgId);
  });

  it('checks a future overlapping interval when the replacement precedes the original payment', async () => {
    const { invoice, receipt, customerId, reverse, request, middle, past } = await settlementShop();
    const invoiceId = await invoice();

    await reverse(await receipt(invoiceId, '1000', middle), 'SR', today);
    expect((await request('sales/tranches', {
      invoiceId, customerId, amountMajor: '1', paymentMode: 'bank_transfer', paymentDate: past, bankAccountCode,
    })).status).toBe(409);
  });

  it('keeps manual allocations on each Business Unit within its own balance', async () => {
    const { orgId, customerId, post, request, line, past, middle, reverse, checkDates } = await settlementShop();
    const { businessUnit } = await post<{ businessUnit: { id: string } }>('masters/business-units', {
      code: 'ALT', name: 'Alternate', priorityRank: 2,
    });
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'SKU2', name: 'Tablet', defaultBusinessUnitId: businessUnit.id, purchaseCostMajor: '200', salePriceMajor: '1000',
    });

    await post('inventory/adjustments', { direction: 'in', productId: product.id, date: past, qty: 1, unitCostMajor: '200' });

    const { invoiceId } = await post<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: past, lines: [line, { ...line, productId: product.id }],
    });
    const [first] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.productId, line.productId)));
    const manual = (paymentDate: string, businessUnitId = first?.businessUnitId) => ({
      customerId, invoiceId, paymentDate, paymentMode: 'bank_transfer', bankAccountCode,
      allocationMode: 'manual', amountMajor: '1000', manualSplits: [{ businessUnitId, amountMajor: '1000' }],
    });
    const original = await post<{ receiptId: string }>('sales/tranches', manual(past));

    await reverse(original.receiptId, 'SR');
    expect((await request('sales/tranches', manual(middle))).status).toBe(409);
    await post('sales/tranches', manual(middle, businessUnit.id));
    await checkDates(date => request('sales/tranches', manual(date)));
    await assertTenantInvariants(db, orgId);
  });

  it('reserves both foreign and carrying amounts for a voided Supplier Payment', async () => {
    const { orgId, line, supplierId, past, request, post, reverse, checkDates } = await settlementShop();
    const currency = { currencyCode: 'USD', exchangeRate: '280' };
    const { bill } = await post<{ bill: { id: string } }>('purchases/bills', {
      ...currency, supplierId, billDate: past, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '50' }],
    });
    const data = { ...currency, supplierId, billId: bill.id, amountMajor: '50', paymentDate: past, bankAccountCode };
    const { payment } = await post<{ payment: { id: string } }>('purchases/payments', data);

    await reverse(payment.id, 'VP');
    await checkDates(paymentDate => request('purchases/payments', { ...data, paymentDate, exchangeRate: '279' }));
    await assertTenantInvariants(db, orgId);
  });
});
