import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, businessUnits, inventoryCostLayers, journalLines, purchaseOrderLines, withTenantTx,
} from '@tezaccount/db';
import { NOMINAL_CODES as codes } from '../modules/ledger/nominal-codes.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Invoice Stock by receiving Business Unit', () => {
  it.each(['Supplier Bill', 'split Supplier Bill', 'Goods Receipt Note'])('clears every lot from a %s while billing in B', async source => {
    const { request, orgId, customerId, supplierId, past } = await shop();
    const [unitA] = await withTenantTx(db, orgId, tx => tx.select().from(businessUnits));
    const unit = async (code: string, priorityRank: number) => {
      const added = await request('masters/business-units', { code, name: 'Unit ' + code, priorityRank });

      return (await added.json() as { businessUnit: { id: string } }).businessUnit.id;
    };
    const unitB = await unit('B', 2);
    const unitC = source === 'split Supplier Bill' ? await unit('C', 3) : null;
    const created = await request('masters/products', {
      code: 'SKU2', name: 'Adapter', productType: 'stock', defaultBusinessUnitId: unitA?.id,
      purchaseCostMajor: '100', salePriceMajor: '300',
    });
    const { product } = await created.json() as { product: { id: string } };
    const productId = product.id;
    const lines = [{ productId, qty: 2, unitCostMajor: '100' }];

    if (source === 'Goods Receipt Note') {
      const order = await request('purchases/orders', { supplierId, orderDate: past, lines });

      expect(order.status, await order.clone().text()).toBe(201);
      const { purchaseOrder } = await order.json() as { purchaseOrder: { id: string } };
      const [line] = await withTenantTx(db, orgId, tx => tx.select().from(purchaseOrderLines));
      const received = await request('purchases/goods-receipts', {
        supplierId, sourcePoId: purchaseOrder.id, receiptDate: past,
        lines: [{ orderLineId: line?.id, expectedReceived: 0, qty: 2 }],
      });

      expect(received.status, await received.clone().text()).toBe(201);
    } else {
      const bill = await request('purchases/bills', {
        supplierId, billDate: past,
        lines: unitC ? [...lines, { productId, businessUnitId: unitC, qty: 1, unitCostMajor: '80.05' }] : lines,
      });

      expect(bill.status, await bill.clone().text()).toBe(201);
    }

    const layers = () => withTenantTx(db, orgId, tx => tx.select().from(inventoryCostLayers)
      .where(eq(inventoryCostLayers.productId, productId)));
    const first = (await layers()).find(row => Number(row.qtyInBase) === 2);
    const freight = await request('manufacturing/landed-costs', {
      date: today, reference: 'Freight', totalChargesMajor: '20', targetCostLayerIds: [first?.id],
    });

    expect(freight.status, await freight.clone().text()).toBe(201);
    const invoice = await request('sales/invoices', {
      customerId, invoiceDate: today,
      lines: [{ productId, businessUnitId: unitB, qty: unitC ? 3 : 2, unitPriceMajor: '300' }],
    });

    expect(invoice.status, await invoice.clone().text()).toBe(201);
    expect((await layers()).every(layer => layer.remainingCostMinor === 0n)).toBe(true);
    const postings = await withTenantTx(db, orgId, tx => tx.select({
      code: accounts.code, unit: journalLines.businessUnitId, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    }).from(journalLines).innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(eq(journalLines.productId, productId)));
    const stock = postings.filter(row => row.code === codes.STOCK);
    const net = (unit: string | undefined | null) => stock.filter(row => row.unit === unit)
      .reduce((sum, row) => sum + row.debit - row.credit, 0n);

    expect(postings.filter(row => row.code === codes.COGS)).toMatchObject([{ unit: unitB, debit: unitC ? 30005n : 22000n }]);
    expect(stock.filter(row => row.credit > 0n)).toHaveLength(unitC ? 2 : 1);
    expect([net(unitA?.id), net(unitB), net(unitC)]).toEqual([0n, 0n, 0n]);
    await assertTenantInvariants(db, orgId);
  });
});
