import { describe, expect, it } from 'vitest';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { db, shop, today } from './workflow-shop.fixture.js';

type Statements = Awaited<ReturnType<typeof getAccountingStatements>>;

describe.skipIf(!process.env.RUN_PG_TESTS)('Cash basis Nominal Activities', () => {
  it('scales settled lines before paging and excludes unpaid Invoice Slices', async () => {
    const { request, orgId, customerId, line, past } = await shop();
    const { businessUnit } = await createBusinessUnit(db, {
      organizationId: orgId, code: 'LAB', name: 'Labour', priorityRank: 2, isDefault: false, colorHex: '#125599',
    });
    const product = await request('masters/products', {
      code: 'LABOUR', name: 'Labour', productType: 'service', salePriceMajor: '100', defaultBusinessUnitId: businessUnit.id,
    });

    expect(product.status).toBe(201);

    const { product: service } = await product.json() as { product: { id: string } };
    const sale = await request('sales/invoices', {
      customerId, invoiceDate: past, lines: [line, line, { productId: service.id, qty: 1, unitPriceMajor: '100' }],
    });

    expect(sale.status).toBe(201);

    const { invoiceId } = await sale.json() as { invoiceId: string };
    const receipt = await request('sales/tranches', {
      customerId, invoiceId, paymentDate: today, amountMajor: '500.01', paymentMode: 'bank_transfer',
      bankAccountCode: codes.CURRENT_BANK, allocationMode: 'priority_waterfall',
    });

    expect(receipt.status).toBe(201);

    const path = 'accounting/statements?basis=cash&fromDate=' + today + '&toDate=' + today;
    const read = async (suffix = '') => {
      const response = await request(path + suffix);

      expect(response.status).toBe(200);

      return await response.json() as Statements;
    };
    const cash = await read();
    const saleRows = cash.nominalRows.filter(r => r.voucherType === 'SI');

    expect(cash.trialBalance.rows.find(r => r.accountCode === codes.SALES_INCOME)?.grossCredit).toBe(500.01);
    expect(saleRows.map(r => [r.accountCode, r.debit, r.credit])).toEqual([
      [codes.DEBTORS, 250.01, 0], [codes.SALES_INCOME, 0, 250.01], [codes.COGS, 50, 0], [codes.STOCK, 0, 50],
      [codes.DEBTORS, 250, 0], [codes.SALES_INCOME, 0, 250], [codes.COGS, 50, 0], [codes.STOCK, 0, 50],
    ]);
    expect(saleRows.every(r => r.date === past && r.businessUnitName === 'General')).toBe(true);
    expect((await read('&businessUnitId=' + businessUnit.id)).nominalRows).toEqual([]);

    const page = await read('&limit=3&offset=' + (cash.nominalRows.length - 4));

    expect(page.nominalActivityCount).toBe(cash.nominalRows.length);
    expect(page.nominalRows).toEqual(saleRows.slice(4, 7));

    const masked = await getAccountingStatements(db, orgId, 'cash', undefined, { fromDate: today, toDate: today }, {
      actorRole: 'clerk', permissions: {},
    });
    const hidden = new Set<string>([codes.CURRENT_BANK, codes.STOCK, codes.COGS]);

    expect(masked.nominalRows).toEqual(cash.nominalRows.filter(row => !hidden.has(row.accountCode)));

    const accrual = await getAccountingStatements(db, orgId, 'accrual', businessUnit.id, { fromDate: past, toDate: past });

    expect(accrual.nominalRows.find(r => r.accountCode === codes.SALES_INCOME)?.credit).toBe(100);
  });
});
