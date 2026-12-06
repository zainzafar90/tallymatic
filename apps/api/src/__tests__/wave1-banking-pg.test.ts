import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, salesInvoices, supplierBills, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { createSupplier } from '../modules/masters/supplier-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 1 Slice 1.3 — Banking, Off-Ledger PDC, Transfers, EP & Contra', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('keeps PDCs off-ledger until CLEAR, enforces pdcMachine guards, posts TRI/EP/CN, and balances SQL TB', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Bank ${suffix}`, slug: `bnk-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `bnk-${suffix}@tallymatic.pk`);

    const { businessUnit } = await createBusinessUnit(appDb, {
      organizationId: tenant.org.id,
      code: 'SOL',
      name: 'Solar',
      colorHex: '#0EA5E9',
      priorityRank: 1,
      isDefault: true,
    });
    const { supplier } = await createSupplier(appDb, {
      organizationId: tenant.org.id,
      businessName: 'Dual Counterparty Traders',
      termDays: 30,
      isTaxFiler: true,
    });
    const { customer } = await createCustomer(appDb, {
      organizationId: tenant.org.id,
      businessName: 'Dual Counterparty Traders',
      termDays: 30,
      defaultDiscountPct: 0,
      isTaxFiler: true,
      linkedSupplierId: supplier.id,
    });
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'Inverter 5kW',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: '100000.00',
      purchaseCostMajor: '70000.00',
      lowStockThreshold: 1,
      trackLots: true,
      trackSerials: false,
      trackShelfExpiry: false,
      warrantyCapPolicy: 'none',
      supplierWarrantyBufferDays: 0,
    });

    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: tenant.org.id,
        actorId: ownerId,
        actorRole: 'owner',
        canOverrideWarranty: true,
      }),
    });

    const post = (path: string, body: unknown, key?: string) =>
      app.request(path, {
        method: 'POST',
        headers: key ? { 'Content-Type': 'application/json', 'Idempotency-Key': key } : { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    /* Seed stock via VI (140,000 AP) and sell 1 unit via SI (100,000 AR) */
    const viRes = await post('/api/purchases/bills', {
      supplierId: supplier.id,
      billDate: today,
      lines: [{ productId: product.id, qty: 2, unitCostMajor: '70000.00' }],
    });
    expect(viRes.status).toBe(201);
    const viJson = (await viRes.json()) as { bill: { id: string } };

    const siRes = await post('/api/sales/invoices', {
      customerId: customer.id,
      invoiceDate: today,
      lines: [{ productId: product.id, qty: 1, unitPriceMajor: '100000.00' }],
    });
    expect(siRes.status).toBe(201);
    const siJson = (await siRes.json()) as { invoiceId: string };

    const tbBeforePdc = await getAccountingStatements(appDb, tenant.org.id, 'accrual');

    /* 1. Record PDCR for 60,000 -> must stay completely off-ledger */
    const pdcRes = await post('/api/banking/pdcs', {
      direction: 'PDCR',
      partyId: customer.id,
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK,
      issuingBankName: 'Meezan Bank',
      chequeNumber: `CHQ-${suffix}`,
      chequeDate: today,
      depositDate: today,
      amountMajor: '60000.00',
    });
    expect(pdcRes.status).toBe(201);
    const pdcJson = (await pdcRes.json()) as { pdc: { id: string; status: string } };
    expect(pdcJson.pdc.status).toBe('received');

    const tbAfterPdcCreate = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(tbAfterPdcCreate.trialBalance.totalGrossDebit).toBe(tbBeforePdc.trialBalance.totalGrossDebit);

    /* 2. Direct received -> CLEAR must fail (409); PRESENT -> BOUNCE -> PRESENT -> CLEAR posts SR */
    const badClear = await post(`/api/banking/pdcs/${pdcJson.pdc.id}/transition`, { event: 'CLEAR', actionDate: today });
    expect(badClear.status).toBe(409);

    expect((await post(`/api/banking/pdcs/${pdcJson.pdc.id}/transition`, { event: 'PRESENT' })).status).toBe(200);
    expect((await post(`/api/banking/pdcs/${pdcJson.pdc.id}/transition`, { event: 'BOUNCE' })).status).toBe(200);
    expect((await post(`/api/banking/pdcs/${pdcJson.pdc.id}/transition`, { event: 'PRESENT' })).status).toBe(200);

    const cleared = await post(`/api/banking/pdcs/${pdcJson.pdc.id}/transition`, { event: 'CLEAR', actionDate: today }, `clr-${suffix}`);
    expect(cleared.status, await cleared.clone().text()).toBe(200);
    const clearedJson = (await cleared.json()) as { pdc: { status: string; clearedSettlementId: string | null } };
    expect(clearedJson.pdc.status).toBe('cleared');
    expect(clearedJson.pdc.clearedSettlementId).toBeTruthy();

    /* Terminal cleared PDC cannot be voided */
    expect((await post(`/api/banking/pdcs/${pdcJson.pdc.id}/transition`, { event: 'VOID' })).status).toBe(409);

    /* 3. Contra Payment offsets remaining 40,000 AR against 140,000 AP */
    const contraRes = await post('/api/banking/contra', {
      contraDate: today,
      customerId: customer.id,
      supplierId: supplier.id,
      invoiceId: siJson.invoiceId,
      billId: viJson.bill.id,
      amountMajor: '40000.00',
    });
    expect(contraRes.status, await contraRes.clone().text()).toBe(201);

    const [invAfter] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(salesInvoices).where(eq(salesInvoices.id, siJson.invoiceId))
    );
    const [billAfter] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(supplierBills).where(eq(supplierBills.id, viJson.bill.id))
    );
    expect(invAfter?.balanceDueMinor).toBe(0n);
    expect(invAfter?.status).toBe('paid');
    expect(billAfter?.balanceDueMinor).toBe(10000000n);

    /* 4. Bank Transfer (TRI) + Operating Expense (EP) */
    const triRes = await post('/api/banking/transfers', {
      transferDate: today,
      fromAccountCode: NOMINAL_CODES.CURRENT_BANK,
      toAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      amountMajor: '10000.00',
    });
    expect(triRes.status).toBe(201);

    const epRes = await post('/api/banking/vouchers', {
      docType: 'EP',
      voucherDate: today,
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      offsetAccountCode: NOMINAL_CODES.OFFICE_MAINTENANCE,
      amountMajor: '2500.00',
      memo: 'Shop electricity & AC service',
    });
    expect(epRes.status).toBe(201);

    const finalStatements = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(finalStatements.trialBalance.isBalanced).toBe(true);
    expect(finalStatements.trialBalance.totalGrossDebit).toBe(finalStatements.trialBalance.totalGrossCredit);
  });
});
