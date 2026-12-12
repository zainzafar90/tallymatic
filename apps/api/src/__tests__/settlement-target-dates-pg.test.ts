import { describe, expect, it } from 'vitest';
import { settlementShop } from './settlement-history.fixture.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Settlement target dates', () => {
  it.each(['Contra SI', 'Contra VI', 'Sales Credit offset', 'LC'])('rejects %s before the target date', async kind => {
    const { orgId, customerId, supplierId, invoice, receipt, line, past, post, request, snapshot } = await settlementShop();
    const sale = kind === 'Sales Credit offset' || kind === 'Contra SI';
    const invoiceId = sale
      ? (await post<{ invoiceId: string }>('sales/invoices', { customerId, invoiceDate: today, lines: [line] })).invoiceId
      : await invoice();
    const { bill } = await post<{ bill: { id: string } }>('purchases/bills', {
      supplierId, billDate: sale ? past : today, lines: [{ productId: line.productId, qty: 1, unitCostMajor: '200' }],
    });
    let settle = (contraDate: string) => request('banking/contra', {
      customerId, supplierId, invoiceId, billId: bill.id, contraDate, amountMajor: '100',
    });

    if (kind === 'Sales Credit offset') {
      const source = await invoice();

      await receipt(source, '1000');

      const { credit } = await post<{ credit: { id: string } }>('sales/credits', {
        invoiceId: source, creditDate: past, refundMode: 'credit_khata', restockType: 'good_stock',
        lines: [{ productId: line.productId, qty: 1 }],
      });

      settle = offsetDate => request('sales/credits/' + credit.id + '/offset', { offsetDate, targetInvoiceId: invoiceId });
    } else if (kind === 'LC') {
      const { lc } = await post<{ lc: { id: string } }>('manufacturing/lcs', {
        supplierId, linkedBillId: bill.id, lcNumber: 'LC-EARLY', currencyCode: 'PKR', amountMajor: '100', exchangeRate: '1',
        openDate: past, maturityDate: today,
      });

      settle = date => request('manufacturing/lcs/' + lc.id + '/utilize', { date });
    }

    const before = await snapshot();
    const early = await settle(past);

    expect(early.status, await early.clone().text()).toBe(400);
    expect(await early.json()).toMatchObject({ code: 'SETTLEMENT_BEFORE_DOCUMENT' });
    expect(await snapshot()).toEqual(before);

    const accepted = await settle(today);

    expect(accepted.ok, await accepted.clone().text()).toBe(true);
    await assertTenantInvariants(db, orgId);
  });
});
