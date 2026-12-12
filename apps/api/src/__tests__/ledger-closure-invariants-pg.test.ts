import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts,
  businessUnits,
  createDb,
  customers,
  inventoryCostLayers,
  orgMemberPolicies,
  products,
  roles,
  stockLots,
  withTenantTx,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { consumeInventoryTx } from '../modules/inventory/lot-consumption.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createCombinedInvoice } from '../modules/sales/combined-invoice.service.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';
import { recordTranchePayment } from '../modules/tranches/tranche-payment.service.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';
const AUTH_URL = process.env.DATABASE_AUTH_URL ?? 'postgresql://tezaccount_auth:tezaccount_auth_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Better Auth, WHT Cashbox, Per-Unit Cash P&L, FIFO Cost', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('authenticates real Better Auth sign-up & cookie session against users/auth_sessions and maps malformed JSON to 400', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const { orgId } = await ensureDemoShopSeeded(adminDb, appDb, `ba-${suffix}`);
    const authApp = createApp({
      db: appDb,
      adminDb,
      authConfig: {
        databaseUrl: AUTH_URL,
        secret: 'test-secret-for-real-better-auth-drizzle-adapter-32chars',
        baseUrl: 'http://127.0.0.1:4001',
      },
    });

    const email = `owner-${suffix}@tezaccount.pk`;
    const signUpRes = await authApp.request('/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'StrongPassword123!', name: 'Real Owner' }),
    });
    expect(signUpRes.status, await signUpRes.clone().text()).toBe(200);
    const cookie = signUpRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(cookie).toContain('better-auth.session_token');
    const signedUp = (await signUpRes.json()) as { user: { id: string } };

    /* Authenticated user without org membership gets 403, never falls back */
    const noMemberRes = await authApp.request('/api/khata/overview', {
      headers: { Cookie: cookie },
    });
    expect(noMemberRes.status).toBe(403);

    /* Grant active membership in org and verify authenticated API succeeds */
    const [ownerRole] = await adminDb.select().from(roles).where(eq(roles.organizationId, orgId)).limit(1);
    await adminDb.insert(orgMemberPolicies).values({
      organizationId: orgId,
      userId: signedUp.user.id,
      roleId: ownerRole?.id ?? crypto.randomUUID(),
      isOrgAdmin: true,
      status: 'active',
    });

    const okRes = await authApp.request('/api/khata/overview', {
      headers: { Cookie: cookie },
    });
    expect(okRes.status).toBe(200);
    const overview = (await okRes.json()) as { org: { id: string } };
    expect(overview.org.id).toBe(orgId);

    /* Malformed JSON returns 400 (never 500) */
    const badJson = await authApp.request('/api/sales/tranches', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'http://127.0.0.1:4000', 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    expect(badJson.status).toBe(400);
  });

  it('balances WHT with direct Business Unit cashbox and isolates per-Unit Cash-Basis P&L under Priority Waterfall', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `WhtCash ${suffix}`, slug: `wht-${suffix}` });

    const fx = await withTenantTx(appDb, tenant.org.id, async (tx) => {
      const [bank] = await tx.select().from(accounts).where(eq(accounts.code, NOMINAL_CODES.CURRENT_BANK));
      const [unitA, unitB] = await tx
        .insert(businessUnits)
        .values([
          { organizationId: tenant.org.id, code: 'UA', name: 'Unit A', priorityRank: 1, defaultCashAccountId: bank?.id },
          { organizationId: tenant.org.id, code: 'UB', name: 'Unit B', priorityRank: 2 },
        ])
        .returning();
      const [cust] = await tx
        .insert(customers)
        .values({ organizationId: tenant.org.id, accountNumber: 'C-1', businessName: 'Direct Cash Buyer' })
        .returning();
      const [prodA, prodB] = await tx
        .insert(products)
        .values([
          { organizationId: tenant.org.id, code: 'PA', name: 'Item A', defaultBusinessUnitId: unitA?.id, salePriceMinor: 10000n, purchaseCostMinor: 6000n },
          { organizationId: tenant.org.id, code: 'PB', name: 'Item B', defaultBusinessUnitId: unitB?.id, salePriceMinor: 10000n, purchaseCostMinor: 6000n },
        ])
        .returning();

      for (const prod of [prodA, prodB]) {
        if (!prod) {
          continue;
        }

        const [lot] = await tx
          .insert(stockLots)
          .values({
            organizationId: tenant.org.id, productId: prod.id, warehouseId: tenant.mainWarehouse.id,
            lotCode: `L-${prod.code}`, receivedDate: today, qtyReceivedBase: '10', qtyRemainingBase: '10',
          })
          .returning();
        await tx.insert(inventoryCostLayers).values({
          organizationId: tenant.org.id, productId: prod.id, warehouseId: tenant.mainWarehouse.id,
          lotId: lot?.id, layerDate: today, sourceType: 'OS', sourceId: crypto.randomUUID(),
          qtyInBase: '10', qtyRemainingBase: '10', unitCostMinor: 6000n, remainingCostMinor: 60000n,
        });
      }

      return { unitA, unitB, cust, prodA, prodB };
    });

    const inv = await createCombinedInvoice(appDb, {
      organizationId: tenant.org.id,
      customerId: fx.cust?.id ?? '',
      invoiceDate: today,
      lines: [
        { productId: fx.prodA?.id ?? '', qty: 1, unitPriceMinor: '10000', taxRatePct: 0 },
        { productId: fx.prodB?.id ?? '', qty: 1, unitPriceMinor: '10000', taxRatePct: 0 },
      ],
    });

    /* Pay 9000 cash + 1000 WHT in Priority Waterfall -> clears Unit A (10000) ONLY, Unit B = 0 */
    await recordTranchePayment(appDb, {
      organizationId: tenant.org.id,
      customerId: fx.cust?.id ?? '',
      invoiceId: inv.invoice.id,
      paymentDate: today,
      amountMinor: '9000',
      whtMinor: '1000',
      paymentMode: 'bank_transfer',
      allocationMode: 'priority_waterfall',
    });

    const cashA = await getAccountingStatements(appDb, tenant.org.id, 'cash', fx.unitA?.id);
    const cashB = await getAccountingStatements(appDb, tenant.org.id, 'cash', fx.unitB?.id);
    expect(cashA.trialBalance.isBalanced).toBe(true);
    expect(cashA.profitAndLoss.revenue).toBe(100);
    expect(cashB.trialBalance.isBalanced).toBe(true);
    expect(cashB.profitAndLoss.revenue).toBe(0);
  });

  it('persists remainingCostMinor across 4 separate quarter-unit FIFO transactions totaling exact 101 paisa', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `FifoDb ${suffix}`, slug: `fifodb-${suffix}` });

    const prodId = await withTenantTx(appDb, tenant.org.id, async (tx) => {
      const [prod] = await tx
        .insert(products)
        .values({ organizationId: tenant.org.id, code: 'FRAC', name: 'Cable Roll', salePriceMinor: 200n, purchaseCostMinor: 101n })
        .returning();
      const [lot] = await tx
        .insert(stockLots)
        .values({
          organizationId: tenant.org.id, productId: prod?.id ?? '', warehouseId: tenant.mainWarehouse.id,
          lotCode: 'ROLL-1', receivedDate: today, qtyReceivedBase: '1', qtyRemainingBase: '1',
        })
        .returning();
      await tx.insert(inventoryCostLayers).values({
        organizationId: tenant.org.id, productId: prod?.id ?? '', warehouseId: tenant.mainWarehouse.id,
        lotId: lot?.id, layerDate: today, sourceType: 'OS', sourceId: crypto.randomUUID(),
        qtyInBase: '1', qtyRemainingBase: '1', unitCostMinor: 101n, remainingCostMinor: 101n,
      });

      return prod?.id ?? '';
    });

    let totalCost = 0n;

    for (let step = 0; step < 4; step += 1) {
      const res = await withTenantTx(appDb, tenant.org.id, (tx) =>
        consumeInventoryTx(tx, { productId: prodId, warehouseId: tenant.mainWarehouse.id, qty: 0.25, method: 'fifo', issueDate: today })
      );
      totalCost += res.consumed.totalCostMinor;
    }

    expect(totalCost).toBe(101n);
  });
});
