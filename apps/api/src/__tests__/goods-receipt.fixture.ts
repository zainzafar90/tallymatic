import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import {
  accounts, businessUnits, createDb, inventoryCostLayers, journalLines, products,
  purchaseOrderLines, stockLots, suppliers, withTenantTx,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createPurchaseOrder } from '../modules/purchases/purchase-order.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';

const adminDb = createDb(process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount');
const db = createDb(process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount');
const date = '2026-01-02';

type ForeignPrice = { currencyCode: string; exchangeRate: string; unitCostMajor: string };

export async function goodsReceiptFixture(qty = 10, price: string | ForeignPrice = '1001') {
  const slug = `grn-${randomUUID()}`;
  const { org } = await bootstrapTenantOrg(adminDb, { name: 'Goods Receipt Note test', slug });
  const organizationId = org.id;
  const actorId = await ensureOrgOwnerUser(adminDb, organizationId, `${slug}@example.test`);
  const { supplierId, productId } = await withTenantTx(db, organizationId, async tx => {
    const [unit] = await tx.insert(businessUnits).values({ organizationId, code: 'A', name: 'Parts', isDefault: true }).returning();
    const [sup] = await tx.insert(suppliers).values({ organizationId, accountNumber: 'SUP', businessName: 'Parts Supplier' }).returning();
    const [product] = await tx.insert(products).values({
      organizationId, code: 'P1', name: 'Filter', productType: 'stock', defaultBusinessUnitId: unit?.id,
      purchaseCostMinor: 1001n, defaultShelfLifeDays: 30, defaultSupplierWarrantyDays: 60,
    }).returning();

    if (!sup || !product) {
      throw new Error('Purchase fixture failed');
    }

    return { supplierId: sup.id, productId: product.id };
  });
  const { currencyCode, exchangeRate, ...cost } = typeof price === 'string'
    ? { currencyCode: undefined, exchangeRate: undefined, unitCostMinor: price }
    : price;
  const { purchaseOrder } = await createPurchaseOrder(db, {
    organizationId, actorId, orderDate: date, supplierId, currencyCode, exchangeRate, lines: [{ productId, qty, ...cost }],
  });
  const sourcePoId = purchaseOrder.id;
  const [line] = await withTenantTx(db, organizationId, tx => tx.select().from(purchaseOrderLines));
  const orderLineId = line?.id;
  const appFor = (permissions?: Record<string, string[]>) => createApp({
    db, adminDb, resolveSession: async () => ({ organizationId, actorId, actorRole: permissions ? 'manager' : 'owner', permissions, canOverrideWarranty: true }),
  });
  const app = appFor();
  const post = (path: string, payload: unknown, key: string = randomUUID(), api = app) => api.request(`/api/purchases/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(payload),
  });
  const receive = (received: number, expectedReceived = 0, serialNumber?: string) => ({
    sourcePoId, supplierId, receiptDate: date, lines: [{ orderLineId, expectedReceived, qty: received, serialNumber }],
  });

  async function balances(ordered: number, received: number, billed: number, stock: bigint, accrual: bigint, payable: bigint) {
    await assertTenantInvariants(db, organizationId);
    await withTenantTx(db, organizationId, async tx => {
      const [row] = await tx.select().from(purchaseOrderLines);

      expect([Number(row?.qtyOrderedBase), Number(row?.qtyReceivedBase), Number(row?.qtyBilledBase)]).toEqual([ordered, received, billed]);
      const lots = await tx.select().from(stockLots);
      const layers = await tx.select().from(inventoryCostLayers);

      expect(lots.reduce((sum, l) => sum + Number(l.qtyRemainingBase), 0)).toBeCloseTo(received);
      expect(layers.reduce((sum, l) => sum + (l.remainingCostMinor ?? 0n), 0n)).toBe(stock);
      const postings = await tx.select({ line: journalLines, code: accounts.code }).from(journalLines)
        .innerJoin(accounts, eq(accounts.id, journalLines.accountId));
      const net = (code: string) => postings.filter(p => p.code === code).reduce((s, p) => s + p.line.debitBaseMinor - p.line.creditBaseMinor, 0n);

      expect(net(NOMINAL_CODES.STOCK)).toBe(stock);
      expect(net(NOMINAL_CODES.ACCRUALS)).toBe(-accrual);
      expect(net(NOMINAL_CODES.TRADE_CREDITORS)).toBe(-payable);
    });
  }

  return { date, app, appFor, post, receive, balances, sourcePoId, supplierId, productId, organizationId, db };
}

export async function receivedBill(response: Response, fixture: Awaited<ReturnType<typeof goodsReceiptFixture>>, qty: number) {
  expect(response.status, await response.clone().text()).toBe(201);
  const { receipt } = await response.json() as { receipt: { id: string; lines: Array<{ id: string }> } };

  return {
    sourceReceiptId: receipt.id, sourcePoId: fixture.sourcePoId, supplierId: fixture.supplierId, billDate: fixture.date,
    lines: [{ productId: fixture.productId, receiptLineId: receipt.lines[0]?.id, qty, expectedBilled: 0 }],
  };
}
