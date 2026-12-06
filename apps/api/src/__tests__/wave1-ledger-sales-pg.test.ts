import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, journalEntries, withTenantTx } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getAccountingStatements } from '../modules/ledger/accounting.query.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { createBusinessUnit } from '../modules/masters/business-unit-masters.service.js';
import { createCustomer } from '../modules/masters/customer-masters.service.js';
import { createProduct } from '../modules/masters/product-masters.service.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Wave 1 Slice 1.4 — Manual JVs, Atomic Reversals & Sales Orders', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('rejects unbalanced JN, posts balanced JN, reverses via DB trigger, blocks double-reversal, and fulfills SO', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tenant = await bootstrapTenantOrg(adminDb, { name: `Ledger ${suffix}`, slug: `ldg-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, tenant.org.id, `ldg-${suffix}@tallymatic.pk`);

    const { businessUnit } = await createBusinessUnit(appDb, {
      organizationId: tenant.org.id,
      code: 'GEN',
      name: 'General',
      colorHex: '#0F766E',
      priorityRank: 1,
      isDefault: true,
    });
    const { customer } = await createCustomer(appDb, {
      organizationId: tenant.org.id,
      businessName: 'Crescent Builders',
      termDays: 15,
      defaultDiscountPct: 0,
      isTaxFiler: true,
    });
    const { product } = await createProduct(appDb, {
      organizationId: tenant.org.id,
      name: 'Hybrid Inverter 8kW',
      productType: 'stock',
      defaultBusinessUnitId: businessUnit.id,
      salePriceMajor: '150000.00',
      purchaseCostMajor: '110000.00',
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

    /* 1. Unbalanced manual JV rejected (400) */
    const badJv = await post('/api/accounting/journals', {
      entryDate: today,
      memo: 'Unbalanced test entry',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '5000.00' },
        { accountCode: NOMINAL_CODES.GENERAL_RESERVES, creditMajor: '4500.00' },
      ],
    });
    expect(badJv.status).toBe(400);

    /* 2. Balanced manual JV posted */
    const goodJv = await post(
      '/api/accounting/journals',
      {
        entryDate: today,
        memo: 'Owner capital injection',
        lines: [
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '50000.00' },
          { accountCode: NOMINAL_CODES.GENERAL_RESERVES, creditMajor: '50000.00' },
        ],
      },
      `jn-${suffix}`
    );
    expect(goodJv.status, await goodJv.clone().text()).toBe(201);
    const jvJson = (await goodJv.json()) as { journal: { id: string; voucherNo: string } };

    /* 3. Reverse manual JV -> exercises posted -> reversed PG trigger with linked reversal_of_entry_id */
    const revRes = await post(
      `/api/accounting/journals/${jvJson.journal.id}/reverse`,
      { reversalDate: today, reason: 'Entered into wrong cashbox' },
      `rev-${suffix}`
    );
    expect(revRes.status, await revRes.clone().text()).toBe(201);
    const revJson = (await revRes.json()) as { reversal: { reversalId: string } };

    const [origAfter] = await withTenantTx(appDb, tenant.org.id, (tx) =>
      tx.select().from(journalEntries).where(eq(journalEntries.id, jvJson.journal.id))
    );
    expect(origAfter?.status).toBe('reversed');
    expect(origAfter?.reversedByEntryId).toBe(revJson.reversal.reversalId);

    /* 4. Double-reversal blocked (409 terminal reversed) */
    const dupRev = await post(`/api/accounting/journals/${jvJson.journal.id}/reverse`, {
      reversalDate: today,
      reason: 'Second attempt',
    });
    expect(dupRev.status).toBe(409);

    /* 5. Create Sales Order -> fulfill via orderMachine */
    const soRes = await post('/api/sales/orders', {
      customerId: customer.id,
      docDate: today,
      lines: [{ productId: product.id, qty: 2, unitPriceMajor: '150000.00' }],
    });
    expect(soRes.status, await soRes.clone().text()).toBe(201);
    const soJson = (await soRes.json()) as { order: { id: string; status: string; totalMinor: string } };
    expect(soJson.order.status).toBe('approved');
    expect(soJson.order.totalMinor).toBe('30000000');

    const fulfillRes = await post(`/api/sales/orders/${soJson.order.id}/fulfill`, {});
    expect(fulfillRes.status).toBe(200);
    const fulfillJson = (await fulfillRes.json()) as { order: { status: string } };
    expect(fulfillJson.order.status).toBe('fulfilled');

    /* 6. REPEATABLE READ Trial Balance balanced and net zero after reversal */
    const statements = await getAccountingStatements(appDb, tenant.org.id, 'accrual');
    expect(statements.trialBalance.isBalanced).toBe(true);
    expect(statements.trialBalance.totalClosingDebit).toBe(0);
    expect(statements.trialBalance.totalClosingCredit).toBe(0);
  });
});
