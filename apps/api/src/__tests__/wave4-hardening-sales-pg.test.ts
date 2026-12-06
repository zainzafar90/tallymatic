import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createDb,
  customers,
  employees,
  inventoryCostLayers,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  withTenantTx,
} from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 4 Interrogate Hardening — Sales Credits, Dashboard & Report Engines', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('closes Blockers #1-#4: SC limits, FIFO cost, exact splits, date guard, cross-tenant salesperson', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-hs1-${suffix}`);
    const { orgId: otherOrgId } = await ensureDemoShopSeeded(adminDb, appDb, `w4-hs2-${suffix}`);
    const ownerId = await ensureOrgOwnerUser(adminDb, orgId, `w4-hs-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });
    const [[cust], [prod], [otherEmp]] = await Promise.all([
      withTenantTx(appDb, orgId, (tx) => tx.select().from(customers).limit(1)),
      withTenantTx(appDb, orgId, (tx) => tx.select().from(products).where(eq(products.productType, 'stock')).limit(1)),
      withTenantTx(appDb, otherOrgId, (tx) => tx.select().from(employees).limit(1)),
    ]);

    /* Blocker #4: cross-tenant salesperson rejected */
    if (otherEmp) {
      const xEmpRes = await app.request('/api/sales/pipeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docType: 'SO', customerId: cust?.id, salespersonId: otherEmp.id, docDate: today,
          lines: [{ productId: prod?.id, qty: 1, unitPriceMajor: 100 }],
        }),
      });

      expect(xEmpRes.status).toBe(404);
    }

    /* Post a 3-qty invoice so we can test 3x1 splits, FIFO cost & SC guards */
    const invRes = await app.request('/api/sales/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: cust?.id, invoiceDate: today, dueDate: today,
        lines: [{ productId: prod?.id, qty: 3, unitPriceMajor: 100, taxRatePct: 18 }],
      }),
    });

    expect(invRes.status).toBe(201);
    const invJson = (await invRes.json()) as { invoiceId: string };
    const [origLine] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.invoiceId, invJson.invoiceId))
    );

    /* Mutate product purchaseCostMinor to 0 to prove SC restores actual FIFO consumed cost */
    if (prod) {
      await withTenantTx(appDb, orgId, (tx) =>
        tx.update(products).set({ purchaseCostMinor: 0n }).where(eq(products.id, prod.id))
      );
    }

    /* Blocker #3: creditDate preceding invoiceDate rejected */
    const backDateRes = await app.request('/api/sales/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: invJson.invoiceId, creditDate: '2020-01-01', restockType: 'good_stock',
        lines: [{ invoiceLineId: origLine?.id, productId: prod?.id, qty: 1 }],
      }),
    });

    expect(backDateRes.status).toBe(400);

    /* Blocker #1: duplicate lines exceeding qty rejected */
    const dupRes = await app.request('/api/sales/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: invJson.invoiceId, creditDate: today, restockType: 'good_stock',
        lines: [
          { invoiceLineId: origLine?.id, productId: prod?.id, qty: 2 },
          { invoiceLineId: origLine?.id, productId: prod?.id, qty: 2 },
        ],
      }),
    });

    expect(dupRes.status).toBe(400);

    /* Blocker #2 & #3: 3x1 partial credits sum cleanly with FIFO layer & stock_lots */
    for (let i = 0; i < 3; i++) {
      const scRes = await app.request('/api/sales/credits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceId: invJson.invoiceId, creditDate: today, restockType: 'good_stock',
          lines: [{ invoiceLineId: origLine?.id, productId: prod?.id, qty: 1 }],
        }),
      });

      expect(scRes.status).toBe(201);
    }

    /* Blocker #1: 4th credit & claim after full credit both rejected */
    const overRes = await app.request('/api/sales/credits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: invJson.invoiceId, creditDate: today, restockType: 'good_stock',
        lines: [{ invoiceLineId: origLine?.id, productId: prod?.id, qty: 1 }],
      }),
    });

    expect(overRes.status).toBe(400);
    const claimRes = await app.request('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId: invJson.invoiceId, invoiceLineId: origLine?.id, customerId: cust?.id,
        qty: 1, claimDate: today, resolution: 'credit_note', managerOverrideExpired: true, reason: 'post-sc claim',
      }),
    });

    expect(claimRes.status).toBe(400);

    /* Verify exact invoice settlement + FIFO restock layer with remainingCostMinor > 0 & stock_lot */
    const [[finalInv], scLayers, scLots] = await withTenantTx(appDb, orgId, (tx) =>
      Promise.all([
        tx.select().from(salesInvoices).where(eq(salesInvoices.id, invJson.invoiceId)),
        tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.sourceType, 'SC')),
        tx.select().from(stockLots).where(eq(stockLots.sourceDocType, 'SC')),
      ])
    );

    expect(finalInv?.balanceDueMinor).toBe(0n);
    expect(finalInv?.status).toBe('paid');
    expect(scLayers.length).toBe(3);
    expect(scLayers.every((l) => (l.remainingCostMinor ?? 0n) > 0n)).toBe(true);
    expect(scLots.length).toBe(3);
  });
});
