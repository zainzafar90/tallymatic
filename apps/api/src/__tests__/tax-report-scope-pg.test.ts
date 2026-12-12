import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { queryPurchasedQuantitiesTx, queryTaxDocumentsTx } from '../modules/tax/tax-documents.query.js';
import { queryWithholdingTx } from '../modules/tax/withholding.query.js';
import { reportShop } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

async function taxShop(whtMajor: string) {
  const shop = await reportShop();
  const { read, customerId, supplierId, billId, past } = shop;
  const amount = { paymentDate: past, amountMajor: '90', whtMajor, paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK };
  const { receiptId } = await read<{ receiptId: string }>('sales/tranches', { ...amount, customerId, holdAsAdvance: true });
  const { payment } = await read<{ payment: { id: string } }>('purchases/payments', { ...amount, supplierId, billId });

  return { ...shop, receiptId, paymentId: payment.id };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Tax report scope', () => {
  it('intersects the requested Organization with the transaction for Customer and Supplier withholding', async () => {
    const a = await taxShop('10');
    const b = await taxShop('7');
    const reversal = { voidDate: today, reason: 'Correction' };

    await a.read('sales/receipts/' + a.receiptId + '/void', reversal);
    await a.read('purchases/payments/' + a.paymentId + '/void', reversal);

    for (const side of ['supplier', 'customer'] as const) {
      const rows = (tenant: string, organizationId: string) => withTenantTx(db, tenant, async tx => {
        const identity = await tx.execute(sql`select current_user as role, current_setting('app.current_org_id') as org`);
        const period = { organizationId, fromDate: a.past, toDate: today };

        expect(identity.rows).toEqual([{ role: 'tezaccount_app', org: tenant }]);

        return queryWithholdingTx(tx, side, period);
      }, { accessMode: 'read only' });
      const partyId = side === 'supplier' ? a.supplierId : a.customerId;
      const otherId = side === 'supplier' ? b.supplierId : b.customerId;

      expect(await rows(a.orgId, a.orgId)).toMatchObject([
        { partyId, date: a.past, whtMinor: 1000n }, { partyId, date: today, whtMinor: -1000n },
      ]);
      expect(await rows(b.orgId, b.orgId)).toMatchObject([{ partyId: otherId, date: b.past, whtMinor: 700n }]);
      expect.soft(await rows(a.orgId, b.orgId)).toEqual([]);
      expect.soft(await rows(b.orgId, a.orgId)).toEqual([]);
    }
  });

  it('isolates tax documents and purchased quantities even with conflicting internal Organization filters', async () => {
    const a = await reportShop();
    const b = await reportShop();
    const scope = (tenant: string, organizationId: string) => withTenantTx(db, tenant, async tx => {
      const period = { organizationId, fromDate: a.past, toDate: today };
      const sales = await queryTaxDocumentsTx(tx, 'sales', { ...period, docTypes: ['SI', 'SC'] });
      const bills = await queryTaxDocumentsTx(tx, 'purchases', period);
      const lots = await queryPurchasedQuantitiesTx(tx, period);

      return { sales, bills, lots: [...lots] };
    }, { accessMode: 'read only' });

    for (const shop of [a, b]) {
      await shop.read('sales/invoices', { customerId: shop.customerId, invoiceDate: today, lines: [shop.line] });
    }

    for (const [shop, other] of [[a, b], [b, a]] as const) {
      expect(await scope(shop.orgId, shop.orgId)).toMatchObject({
        sales: [{ partyId: shop.customerId, total: 100000n }], bills: [{ partyId: shop.supplierId, total: 240000n }],
        lots: [[shop.line.productId, 12]],
      });
      expect.soft(await scope(shop.orgId, other.orgId)).toEqual({ sales: [], bills: [], lots: [] });
    }
  });

  it('rejects unsupported Annex J selections before returning a full Supplier list', async () => {
    const { supplierId, past, request, report } = await taxShop('7');
    const input = { engineId: 'tax_compliance', presetName: 'iris_j', fromDate: past, toDate: today };

    expect(await report(input)).toMatchObject([{ supplierCode: 'SUP1', billCount: 1, whtWithheld: 7 }]);

    for (const filter of [{ partyId: supplierId }, { supplierIds: [supplierId] }, { branchId: crypto.randomUUID() }]) {
      const preview = await request('reports/run', { ...input, ...filter });
      const csv = await request('reports/export', { ...input, ...filter, format: 'csv' });

      expect.soft(preview.status, Object.keys(filter)[0]).toBe(400);
      expect.soft(csv.status, Object.keys(filter)[0]).toBe(400);
    }
  });

  it('intersects H1 Product selections and Category subtrees before display and export', async () => {
    const { request, read, report, customerId, supplierId, past, line } = await reportShop();
    const category = async (name: string, parentId?: string) =>
      (await read<{ category: { id: string } }>('masters/categories', { name, parentId })).category.id;
    const root = await category('Parts');
    const child = await category('Display panels', root);
    const { product } = await read<{ product: { id: string } }>('masters/products', {
      code: 'SCREEN', name: 'Replacement screen', categoryId: child, purchaseCostMajor: '4', salePriceMajor: '20',
    });
    const h1 = { engineId: 'tax_compliance', presetName: 'iris_h1', fromDate: past, toDate: today };
    const selected = { ...h1, productIds: [line.productId, product.id], categoryIds: [root, child] };

    await read('purchases/bills', { supplierId, billDate: past, lines: [{ productId: product.id, qty: 3, unitCostMajor: '4' }] });
    await read('sales/invoices', {
      customerId, invoiceDate: today, lines: [{ productId: product.id, qty: 1, unitPriceMajor: '20', taxRatePct: 10 }],
    });

    const expected = [{ productCode: 'SCREEN', purchasedQty: 3, soldQty: 1, closingQty: 2, soldTaxableValue: 20, outputSalesTax: 2 }];

    expect(await report(h1)).toHaveLength(2);
    expect.soft(await report(selected)).toMatchObject(expected);
    expect.soft(await report({ ...h1, categoryIds: [root] })).toMatchObject(expected);
    expect.soft(await report({ ...h1, categoryId: root })).toMatchObject(expected);
    expect.soft(await report({ ...h1, productIds: [product.id] })).toMatchObject(expected);
    expect.soft(await report({ ...selected, productIds: [line.productId] })).toEqual([]);

    const csv = await request('reports/export', { ...selected, format: 'csv' });
    const text = await csv.text();

    expect(csv.status).toBe(200);
    expect(text).toContain('SCREEN');
    expect(text).not.toContain('SKU1');
  });

  it('does not silently discard unsupported scopes on direct annex downloads or H1 reports', async () => {
    const { request, past, supplierId } = await reportShop();
    const branchId = crypto.randomUUID();
    const period = 'fromDate=' + past + '&toDate=' + today;
    const h1 = { engineId: 'tax_compliance', presetName: 'iris_h1', fromDate: past, toDate: today };

    expect.soft((await request('reports/run', { ...h1, branchId })).status).toBe(400);

    for (const path of ['tax/iris/annex-j?', 'tax/iris/annex-h1?']) {
      expect((await request(path + period)).status).toBe(200);
      expect((await request(path + period + '&format=csv')).status).toBe(200);

      for (const param of ['branchId=' + branchId, 'partyId=' + supplierId]) {
        expect.soft((await request(path + period + '&format=csv&' + param)).status, path + param.split('=')[0]).toBe(400);
      }
    }
  });
});
