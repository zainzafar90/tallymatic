import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { salesInvoiceLines, salesInvoices, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { reportShop, shift } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Historical document references', () => {
  it('traces a Sales Credit to the original Sales Invoice without a Branch', async () => {
    const { orgId, customerId, past, line, read, report } = await reportShop();
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: past, lines: [{ ...line, qty: 3 }],
    });

    /* Reproduce a legacy Sales Invoice without Branch. */
    await withTenantTx(db, orgId, tx => tx.update(salesInvoices).set({ branchId: null }).where(eq(salesInvoices.id, invoiceId)));
    await read('sales/credits', {
      invoiceId, creditDate: past, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });

    const aging = () => report({ engineId: 'receivables_aging', presetName: 'aged_debtors_detail', toDate: past });

    expect(await aging()).toMatchObject([{ balance: 2000 }]);
    await read('banking/vouchers', {
      docType: 'ER', voucherDate: today, bankAccountCode: codes.CURRENT_BANK, offsetAccountCode: codes.SALES_INCOME,
      amountMajor: '1', memo: 'Unrelated income',
    });
    expect(await aging()).toMatchObject([{ balance: 2000 }]);
  });

  it.each([
    ['unit_customer_credit', '100', 100],
    ['unit_customer_credit', '60', 100],
    ['cash_refund', '60', 100],
    ['cross_offset_with_clearing', '60', 40],
  ] as const)('ages only the Claim applied to Invoice Slices for %s paid %s', async (surplusMode, paid, due) => {
    const { orgId, customerId, past, line, read, report } = await reportShop();
    const { businessUnit } = await read<{ businessUnit: { id: string } }>('masters/business-units', {
      code: 'UB', name: 'Unit B', priorityRank: 2,
    });
    const { product } = await read<{ product: { id: string } }>('masters/products', {
      code: 'PB', name: 'Item B', defaultBusinessUnitId: businessUnit.id, purchaseCostMajor: '20', salePriceMajor: '100',
    });

    await read('inventory/adjustments', { direction: 'in', date: past, productId: product.id, qty: 1, unitCostMajor: '20' });

    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: past, lines: [
        { ...line, unitPriceMajor: '100', taxRatePct: 0 }, { productId: product.id, qty: 1, taxRatePct: 0 },
      ],
    });
    const [sold] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.productId, line.productId)));
    const aging = () => report({ engineId: 'receivables_aging', presetName: 'aged_debtors_detail', toDate: past });

    await read('sales/tranches', {
      customerId, invoiceId, paymentDate: past, amountMajor: paid, paymentMode: 'cash', bankAccountCode: codes.CASH_ON_HAND,
      allocationMode: 'manual', manualSplits: [{ businessUnitId: sold?.businessUnitId, amountMajor: paid }],
    });
    await read('claims', {
      customerId, invoiceId, invoiceLineId: sold?.id, claimDate: past, qty: 1, resolution: 'invoice_credit',
      surplusMode, reason: 'Faulty display',
    });
    expect(await aging()).toMatchObject([{ balance: due }]);
    await read('banking/vouchers', {
      docType: 'ER', voucherDate: today, bankAccountCode: codes.CURRENT_BANK, offsetAccountCode: codes.SALES_INCOME,
      amountMajor: '1', memo: 'Unrelated income',
    });
    expect(await aging()).toMatchObject([{ balance: due }]);
  });

  it('keeps GST and both annexes in the same period as the GST Control postings', async () => {
    const { orgId, customerId, supplierId, past, line, read } = await reportShop();
    const date = shift(past, 1);
    const { bill } = await read<{ bill: { id: string } }>('purchases/bills', {
      supplierId, billDate: date, lines: [{ productId: line.productId, qty: 2, unitCostMajor: '200', taxRatePct: 18 }],
    });
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: date, lines: [{ ...line, qty: 1, taxRatePct: 18 }],
    });
    const reason = { voidDate: today, reason: 'Incorrect posting' };

    await read('sales/invoices/' + invoiceId + '/void', reason);
    await read('purchases/bills/' + bill.id + '/void', reason);

    for (const [fromDate, toDate, sign] of [[date, date, 1], [today, today, -1], [date, today, 0]] as const) {
      const control = await withTenantTx(db, orgId, tx => tx.execute<{ net: string }>(sql`
        SELECT SUM(l.credit_base_minor - l.debit_base_minor)::text AS net
        FROM journal_lines l JOIN journal_entries j ON j.id = l.journal_entry_id
        JOIN accounts a ON l.account_id = a.id
        WHERE a.code = ${codes.GST_CONTROL} AND j.entry_date BETWEEN ${fromDate} AND ${toDate}
      `));
      const { report } = await read<{ report: ReportExecutionResult }>('reports/run', {
        engineId: 'tax_compliance', presetName: 'gst_summary', fromDate, toDate,
      });
      const query = '?fromDate=' + fromDate + '&toDate=' + toDate;

      expect(control.rows[0]?.net).toBe(String(sign * 10800));
      expect.soft(report.totals).toMatchObject({ outputGst: sign * 180, inputGst: sign * 72, netPayable: sign * 108 });
      expect.soft(await read('tax/iris/annex-h1' + query)).toMatchObject({
        rows: [{ soldQty: sign, purchasedQty: sign * 2, soldTaxableValue: sign * 1000, outputSalesTax: sign * 180 }],
      });
      expect.soft(await read('tax/iris/annex-j' + query)).toMatchObject({
        rows: [{ taxablePurchases: sign * 400, inputSalesTax: sign * 72 }],
      });
    }
  });
});
