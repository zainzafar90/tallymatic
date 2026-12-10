import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  claims,
  createDb,
  inventoryCostLayers,
  journalEntries,
  orgMemberPolicies,
  stockLots,
  withTenantTx,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { reconstructHistoricalLayersTx } from '../modules/reports/historical-stock.helper.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { seedDemoShopSubscription } from '../modules/tenant/seed-demo-subscription.helper.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

function send(app: ReturnType<typeof createApp>, method: 'GET' | 'POST', path: string, body?: unknown, key?: string) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Zero-Cost Claim & RMA Lock-Date Enforcement + Historical Swap Date', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('enforces fixed and rolling lock dates on zero-cost swaps and RMAs and dates historical swaps cleanly', async () => {
    const suffix = `${Date.now().toString().slice(-6)}zl`;
    const { org } = await bootstrapTenantOrg(adminDb, { name: `ZeroLock ${suffix}`, slug: `zl-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `zl-${suffix}@tezaccount.pk`);

    await seedDemoShopSubscription(adminDb, org.id);

    const app = createApp({
      db: appDb, adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'manager',
        canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    expect((await send(app, 'POST', '/api/masters/business-units', { code: 'MOB', name: 'Mobiles', priorityRank: 1 })).status).toBe(201);
    const sup = (await (await send(app, 'POST', '/api/masters/suppliers', { businessName: `Sup ${suffix}`, termDays: 30 })).json()) as { supplier: { id: string } };
    const cust = (await (await send(app, 'POST', '/api/masters/customers', { businessName: `Cust ${suffix}`, termDays: 15 })).json()) as { customer: { id: string } };
    const prod = (await (await send(app, 'POST', '/api/masters/products', {
      name: `ZeroSwap ${suffix}`, productType: 'stock', salePriceMajor: '10', purchaseCostMajor: '0.02',
      warrantyCapPolicy: 'capped_by_supplier', defaultCustomerWarrantyDays: 90, defaultSupplierWarrantyDays: 180, preferredSupplierId: sup.supplier.id,
    })).json()) as { product: { id: string } };

    /* Buy 1 @ 0.02, sell 1, file 2 fractional claims -> 2nd is 0-cost */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-11-01', dueDate: '2026-12-01',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '0.02', lotCode: `L1-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `zl-v1-${suffix}`)).status).toBe(201);
    const si = (await (await send(app, 'POST', '/api/sales/invoices', {
      customerId: cust.customer.id, invoiceDate: '2026-11-02',
      lines: [{ productId: prod.product.id, qty: 1, unitPriceMajor: '10', taxRatePct: 0 }],
    }, `zl-si-${suffix}`)).json()) as { invoiceId: string };
    const lineId = ((await (await send(app, 'GET', `/api/sales/invoices/${si.invoiceId}/detail`)).json()) as { lines: Array<{ id: string }> }).lines[0]?.id ?? '';

    for (const [idx, qty] of [0.3333, 0.3333].entries()) {
      expect((await send(app, 'POST', '/api/claims', {
        customerId: cust.customer.id, invoiceId: si.invoiceId, invoiceLineId: lineId,
        claimDate: '2026-11-03', qty, resolution: 'invoice_credit', reason: `Setup ${idx}`,
      }, `zl-c-${idx}-${suffix}`)).status).toBe(201);
    }

    /* Buy 1 @ 0.01 -> 0.3333 direct_swap consumes 0 minor units */
    expect((await send(app, 'POST', '/api/purchases/bills', {
      supplierId: sup.supplier.id, billDate: '2026-11-04', dueDate: '2026-12-04',
      lines: [{ productId: prod.product.id, qty: 1, unitCostMajor: '0.01', lotCode: `REPL-${suffix}`, supplierWarrantyUntil: '2027-06-01' }],
    }, `zl-v2-${suffix}`)).status).toBe(201);

    const initClaims = await withTenantTx(appDb, org.id, (tx) => tx.select().from(claims).where(eq(claims.sourceInvoiceLineId, lineId)));
    const zeroClaim = initClaims.find((c) => c.carryingCostMinor === 0n);

    expect(zeroClaim?.claimStatus).toBe('approved');
    expect(zeroClaim?.quarantineLotId).toBeTruthy();

    /* 1. Fixed-date and rolling locks reject zero-cost swaps & RMAs */
    const lockModes = [
      { key: 'fix', patch: { lockMode: 'fixed_date' as const, fixedLockDate: '2026-11-30', rollingUnlockDays: 0 } },
      { key: 'rol', patch: { lockMode: 'rolling_days' as const, fixedLockDate: null, rollingUnlockDays: 5 } },
    ];

    for (const { key, patch } of lockModes) {
      await adminDb.update(orgMemberPolicies).set(patch).where(eq(orgMemberPolicies.userId, ownerId));

      const lockedSwap = await send(app, 'POST', '/api/claims', {
        customerId: cust.customer.id, invoiceId: si.invoiceId, invoiceLineId: lineId,
        claimDate: '2026-11-10', qty: 0.3333, resolution: 'direct_swap', reason: `Locked swap ${key}`,
      }, `zl-ls-${key}-${suffix}`);
      expect(lockedSwap.status).toBe(400);
      expect(((await lockedSwap.json()) as { code?: string }).code).toBe('PERIOD_LOCKED');

      const lockedRma = await send(app, 'POST', '/api/claims/settle-rma', {
        claimId: zeroClaim?.id, settledDate: '2026-11-10', outcome: 'supplier_replacement', notes: `Locked RMA ${key}`,
      }, `zl-lr-${key}-${suffix}`);
      expect(lockedRma.status).toBe(400);
      expect(((await lockedRma.json()) as { code?: string }).code).toBe('PERIOD_LOCKED');

      /* Assert zero mutation after locked rejections */
      const [cRows, lRows, layRows] = await withTenantTx(appDb, org.id, (tx) => Promise.all([
        tx.select().from(claims).where(eq(claims.sourceInvoiceLineId, lineId)),
        tx.select().from(stockLots).where(eq(stockLots.productId, prod.product.id)),
        tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.productId, prod.product.id)),
      ]));

      expect(cRows.length).toBe(2);
      expect(cRows.find((c) => c.id === zeroClaim?.id)?.claimStatus).toBe('approved');
      expect(Number(lRows.find((l) => l.lotCode === `REPL-${suffix}`)?.qtyRemainingBase ?? 0)).toBeCloseTo(1, 4);
      expect(Number(lRows.find((l) => l.id === zeroClaim?.quarantineLotId)?.qtyRemainingBase ?? 0)).toBeCloseTo(0.3333, 4);
      expect(lRows.some((l) => l.lotCode.startsWith('RMA-REPL-'))).toBe(false);
      expect(Number(layRows.find((l) => l.lotId === zeroClaim?.quarantineLotId)?.qtyRemainingBase ?? 0)).toBeCloseTo(0.3333, 4);
    }

    /* 2. Unlocked back-dated zero-cost direct_swap skips journal & dates history */
    await adminDb.update(orgMemberPolicies).set({ lockMode: 'none', fixedLockDate: null, rollingUnlockDays: 0 }).where(eq(orgMemberPolicies.userId, ownerId));
    const jeBeforeSwap = await withTenantTx(appDb, org.id, (tx) => tx.select({ id: journalEntries.id }).from(journalEntries));

    const swapRes = await send(app, 'POST', '/api/claims', {
      customerId: cust.customer.id, invoiceId: si.invoiceId, invoiceLineId: lineId,
      claimDate: '2026-11-05', qty: 0.3333, resolution: 'direct_swap', reason: 'Unlocked 0-cost swap',
    }, `zl-okswap-${suffix}`);
    expect(swapRes.status, await swapRes.clone().text()).toBe(201);
    const swapClaimId = ((await swapRes.json()) as { claimId: string }).claimId;

    const [jeAfterSwap, swapRow, histNov06] = await withTenantTx(appDb, org.id, (tx) => Promise.all([
      tx.select({ id: journalEntries.id }).from(journalEntries),
      tx.select().from(claims).where(eq(claims.id, swapClaimId)),
      reconstructHistoricalLayersTx(tx, org.id, '2026-11-06'),
    ]));

    expect(jeAfterSwap.length).toBe(jeBeforeSwap.length);
    expect(swapRow[0]?.journalEntryId).toBeNull();
    expect(swapRow[0]?.claimStatus).toBe('approved');
    const replHist = histNov06.find((h) => h.sourceType === 'VI' && h.layerDate === '2026-11-04');

    expect(replHist?.qtyAsOf).toBeCloseTo(0.6667, 4);

    /* 3. Unlocked 0-cost RMAs settle cleanly without settlement journals */
    const rma1 = await send(app, 'POST', '/api/claims/settle-rma', {
      claimId: zeroClaim?.id, settledDate: '2026-11-10', outcome: 'supplier_replacement', notes: 'Unlocked 0-cost repl',
    }, `zl-okrma1-${suffix}`);
    expect(rma1.status, await rma1.clone().text()).toBe(200);

    const rma2 = await send(app, 'POST', '/api/claims/settle-rma', {
      claimId: swapClaimId, settledDate: '2026-11-11', outcome: 'written_off', notes: 'Unlocked 0-cost writeoff',
    }, `zl-okrma2-${suffix}`);
    expect(rma2.status, await rma2.clone().text()).toBe(200);

    const [jeFinal, finalClaims, finalLayers, finalLots] = await withTenantTx(appDb, org.id, (tx) => Promise.all([
      tx.select({ id: journalEntries.id }).from(journalEntries),
      tx.select().from(claims).where(eq(claims.sourceInvoiceLineId, lineId)),
      tx.select().from(inventoryCostLayers).where(eq(inventoryCostLayers.productId, prod.product.id)),
      tx.select().from(stockLots).where(eq(stockLots.productId, prod.product.id)),
    ]));

    expect(jeFinal.length).toBe(jeBeforeSwap.length);
    expect(finalClaims.find((c) => c.id === zeroClaim?.id)?.claimStatus).toBe('settled');
    expect(finalClaims.find((c) => c.id === swapClaimId)?.claimStatus).toBe('settled');

    const relievedQLayer = finalLayers.find((l) => l.lotId === zeroClaim?.quarantineLotId);
    const replLot = finalLots.find((l) => l.lotCode.startsWith('RMA-REPL-'));
    const replLayer = finalLayers.find((l) => l.lotId === replLot?.id);

    expect(Number(relievedQLayer?.qtyRemainingBase ?? -1)).toBe(0);
    expect(relievedQLayer?.remainingCostMinor).toBe(0n);
    expect(Number(replLayer?.qtyRemainingBase ?? 0)).toBeCloseTo(0.3333, 4);
    expect(replLayer?.remainingCostMinor).toBe(0n);
  });
});
