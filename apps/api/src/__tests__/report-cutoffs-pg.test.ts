import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { goodsReceiptFixture, receivedBill } from './goods-receipt.fixture.js';
import { admin, reportShop, shift } from './report-cutoff.fixture.js';
import { today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Effective dates in aging and tax reports', () => {
  it.each(['cash_refund', 'credit_khata'])('keeps the other Invoice Slice open after %s', async refundMode => {
    const { read, report, customerId, past, line } = await reportShop();
    const { businessUnit } = await read<{ businessUnit: { id: string } }>('masters/business-units', {
      code: 'UA', name: 'Unit A', priorityRank: 2,
    });
    const { product } = await read<{ product: { id: string } }>('masters/products', {
      code: 'PA', name: 'Item A', defaultBusinessUnitId: businessUnit.id, purchaseCostMajor: '20', salePriceMajor: '50',
    });

    await read('inventory/adjustments', { direction: 'in', date: past, productId: product.id, qty: 1, unitCostMajor: '20' });

    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: past, lines: [
        { productId: product.id, qty: 1, taxRatePct: 0 },
        { ...line, unitPriceMajor: '50', taxRatePct: 0 },
      ],
    });
    const paid = refundMode === 'cash_refund' ? '50' : '30';

    await read('sales/tranches', {
      customerId, invoiceId, paymentDate: past, amountMajor: paid, paymentMode: 'cash', bankAccountCode: codes.CASH_ON_HAND,
      allocationMode: 'manual', manualSplits: [{ businessUnitId: businessUnit.id, amountMajor: paid }],
    });

    const { credit } = await read<{ credit: { id: string; cashRefunded: number } }>('sales/credits', {
      invoiceId, creditDate: past, restockType: 'good_stock', refundMode, lines: [{ productId: product.id, qty: 1 }],
    });
    const aging = (toDate: string) => report({ engineId: 'receivables_aging', presetName: 'aged_debtors_detail', toDate });
    const original = await aging(past);

    expect(credit.cashRefunded).toBe(refundMode === 'cash_refund' ? 50 : 0);
    expect(original).toMatchObject([{ balance: 50 }]);

    if (refundMode === 'credit_khata') {
      const offsetDate = shift(past, 1);

      await read('sales/credits/' + credit.id + '/offset', { offsetDate, targetInvoiceId: invoiceId, amountMajor: '15' });
      expect(await aging(past)).toEqual(original);
      expect(await aging(offsetDate)).toMatchObject([{ balance: 35 }]);
    }

    await read('banking/vouchers', {
      docType: 'ER', voucherDate: today, bankAccountCode: codes.CURRENT_BANK, offsetAccountCode: codes.SALES_INCOME,
      amountMajor: '1', memo: 'Unrelated income',
    });
    expect(await aging(past)).toEqual(original);

    if (refundMode === 'credit_khata') {
      expect(await aging(shift(past, 1))).toMatchObject([{ balance: 35 }]);
    }
  });

  it('nets same-day WHT voids and dates Supplier and Customer reversals in both periods', async () => {
    const { past, read, request, report, supplierId, customerId, billId } = await reportShop();
    const filters = { engineId: 'wht_compliance', presetName: 'wht_summary' };
    const amounts = { amountMajor: '90', whtMajor: '10', bankAccountCode: codes.CURRENT_BANK };
    const reason = { voidDate: today, reason: 'Posting error' };
    const path = (from: string, to: string) => 'tax/iris/annex-j?fromDate=' + from + '&toDate=' + to;

    for (const paymentDate of [today, past]) {
      const { payment } = await read<{ payment: { id: string } }>('purchases/payments', {
        supplierId, billId, paymentDate, ...amounts,
      });

      await read('purchases/payments/' + payment.id + '/void', reason);

      if (paymentDate === today) {
        expect(await report({ ...filters, fromDate: today, toDate: today })).toEqual([]);
        expect(await read(path(today, today))).toMatchObject({ rows: [{ whtWithheld: 0 }] });

        const csv = await (await request('reports/export', { ...filters, fromDate: today, toDate: today, format: 'csv' })).text();
        const annex = await (await request(path(today, today) + '&format=csv')).text();

        expect(csv.split('\r\n')).toEqual(['Stream,Voucher #,Date,Cash Paid/Recvd,WHT Withheld']);
        expect(annex.split(',').at(-1)).toBe('0');
      }
    }

    const { receiptId } = await read<{ receiptId: string }>('sales/tranches', {
      customerId, paymentDate: past, paymentMode: 'bank_transfer', holdAsAdvance: true, ...amounts,
    });

    await read('sales/receipts/' + receiptId + '/void', reason);

    for (const [date, sign] of [[past, 1], [today, -1]] as const) {
      const args = { ...filters, fromDate: date, toDate: date };
      const row = { date, cash: 90 * sign, wht: 10 * sign };

      expect(await report(args)).toMatchObject([{ ...row, side: 'Supplier WHT (VPW)' }, { ...row, side: 'Customer WHT (SR)' }]);
      expect(await read(path(date, date))).toMatchObject({ rows: [{ whtWithheld: row.wht }] });

      const register = await (await request('reports/export', { ...args, format: 'csv' })).text();
      const annex = await (await request(path(date, date) + '&format=csv')).text();

      expect(register.split('\r\n').slice(1).map(r => r.split(',').at(-1))).toEqual([String(row.wht), String(row.wht)]);
      expect(annex.split(',').at(-1)).toBe(String(row.wht));
    }

    const combined = await report({ ...filters, fromDate: past, toDate: today });

    expect(combined.map(row => row.wht)).toEqual([10, -10, 10, -10]);
    expect(await read(path(past, today))).toMatchObject({ rows: [{ whtWithheld: 0 }] });
    expect(await read('tax/overview')).toMatchObject({ summary: { whtPayable: 0 } });
  });

  it('reconstructs Annex H1 before and after stock receipt, consumption and reversals', async () => {
    const { past, read, report, request, customerId, line, billId } = await reportShop();
    const before = shift(past, -1);
    const sold = shift(past, 1);
    const restored = shift(past, 2);
    const path = (date: string) => 'tax/iris/annex-h1?fromDate=' + before + '&toDate=' + date;

    expect(await read(path(before))).toMatchObject({ rows: [{ purchasedQty: 0, soldQty: 0, closingQty: 0 }] });

    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', {
      customerId, invoiceDate: sold, lines: [{ ...line, qty: 2 }],
    });

    await read('sales/invoices/' + invoiceId + '/void', { voidDate: restored, reason: 'Wrong customer' });
    await read('purchases/bills/' + billId + '/void', { voidDate: today, reason: 'Duplicate bill' });

    for (const [date, purchasedQty, soldQty, closingQty] of [
      [before, 0, 0, 0], [past, 12, 0, 12], [sold, 12, 2, 10], [restored, 12, 0, 12], [today, 0, 0, 0],
    ] as const) {
      const expected = { purchasedQty, soldQty, closingQty };

      expect(await read(path(date))).toMatchObject({ rows: [expected] });
      expect(await report({ engineId: 'tax_compliance', presetName: 'iris_h1', fromDate: before, toDate: date })).toMatchObject([expected]);

      const csv = await (await request(path(date) + '&format=csv')).text();

      expect(csv.split('\n')[1]?.split(',').slice(3, 6)).toEqual([purchasedQty, soldQty, closingQty].map(String));
    }
  });

  it('includes a Goods Receipt Note until its reversal date', async () => {
    const fixture = await goodsReceiptFixture();
    const { post, receive, date, app, organizationId } = fixture;
    const { sourceReceiptId } = await receivedBill(await post('goods-receipts', receive(3)), fixture, 3);
    const voidDate = shift(date, 1);

    await admin.execute(sql`UPDATE organizations SET stn = 'TEST' WHERE id = ${organizationId}`);
    expect((await post('goods-receipts/' + sourceReceiptId + '/void', { voidDate, reason: 'Incorrect quantity' })).status).toBe(200);

    for (const [toDate, qty] of [[date, 3], [voidDate, 0]] as const) {
      const response = await app.request('/api/tax/iris/annex-h1?fromDate=' + date + '&toDate=' + toDate);

      expect(await response.json()).toMatchObject({ rows: [{ purchasedQty: qty, closingQty: qty }] });
    }
  });

  it('excludes Quarantine Stock and carries earlier purchases into closing quantity', async () => {
    const { customerId, line, past, read } = await reportShop();
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate: past, lines: [line] });

    await read('sales/credits', {
      invoiceId, creditDate: today, restockType: 'quarantine_claim', lines: [{ productId: line.productId, qty: 1 }],
    });
    expect(await read('tax/iris/annex-h1?fromDate=' + today + '&toDate=' + today)).toMatchObject({
      rows: [{ purchasedQty: 0, soldQty: -1, closingQty: 11 }],
    });
  });
});
