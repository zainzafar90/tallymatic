import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  accounts, businessUnits, createDb, journalLines, organizations, products, suppliers, withTenantTx,
} from '@tallymatic/db';
import { postBankTransfer } from '../modules/banking/cash-transfer.service.js';
import { listFxExposures, runMonthEndFxRevaluation } from '../modules/fx/fx-month-end.service.js';
import { postFxRevaluation } from '../modules/fx/fx.service.js';
import { createAccount } from '../modules/ledger/accounts.service.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { fundLcMargin, openLetterOfCredit } from '../modules/manufacturing/lc.service.js';
import { createBranch, createCategory, updateCategory } from '../modules/masters/entity-crud.service.js';
import { createSupplierBill } from '../modules/purchases/supplier-bill.service.js';
import { voidSupplierPayment } from '../modules/purchases/supplier-payment-void.service.js';
import { recordSupplierPayment } from '../modules/purchases/supplier-payment.service.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('FX Overdraft Repayment, Chronology, Historical IFRIC 22 & Non-PKR Base Eval (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('proves FX overdraft repayment zero residual, inflow chronology, historical advance void isolation, and non-PKR base lines', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `FxEdge ${suffix}`, slug: `fxedge-${suffix}` });
    const orgId = tenant.org.id;
    const branchId = tenant.branch.id;
    const seed = await withTenantTx(appDb, orgId, async (tx) => {
      await postJournalInTx(tx, {
        organizationId: orgId, branchId, voucherType: 'JN', entryDate: '2026-01-01', memo: 'Seed bank',
        lines: [
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: 100_000_000n, creditBaseMinor: 0n, cashSettledAt: '2026-01-01T00:00:00.000Z' },
          { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: 100_000_000n },
        ],
      });
      const [bu] = await tx.insert(businessUnits).values({ organizationId: orgId, code: 'MAIN', name: 'Main', isDefault: true, priorityRank: 1 }).returning();
      const [sup] = await tx.insert(suppliers).values({ organizationId: orgId, accountNumber: `SE-${suffix}`, businessName: 'Tokyo Exports', termDays: 30 }).returning();
      const [prod] = await tx.insert(products).values({ organizationId: orgId, code: `PE-${suffix}`, name: 'Sensor', productType: 'stock', defaultBusinessUnitId: bu?.id, purchaseCostMinor: 10_000n, salePriceMinor: 15_000n }).returning();
      const [bankRow] = await tx.select({ sectionId: accounts.sectionId }).from(accounts).where(eq(accounts.code, NOMINAL_CODES.CURRENT_BANK)).limit(1);

      if (!sup || !prod || !bu) {
        throw new Error('Seed failed');
      }

      return { bu, sup, prod, bankSectionId: bankRow?.sectionId ?? '' };
    });

    /* 1. FX overdraft draw USD 100 @ 300 -> repay USD 100 @ 280 -> exact 0 USD / 0 PKR + 2,000 gain */
    const usdBank = await createAccount(appDb, {
      organizationId: orgId, sectionId: seed.bankSectionId, code: 'FXOD1', name: 'USD OD Bank',
      currencyCode: 'USD', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: true,
    });

    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXOD1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-01-05', amountMajor: '100', exchangeRate: '300' });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXOD1', transferDate: '2026-01-06', amountMajor: '100', exchangeRate: '280' });
    /* Backdated inflow rejected */
    await expect(
      postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXOD1', transferDate: '2026-01-04', amountMajor: '10', exchangeRate: '290' })
    ).rejects.toThrow(/Cannot backdate USD bank posting/);
    /* Subsequent USD 1 fund & spend works cleanly with zero negative carrying residual */
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXOD1', transferDate: '2026-01-07', amountMajor: '1', exchangeRate: '280' });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXOD1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-01-08', amountMajor: '1', exchangeRate: '280' });
    await assertTenantInvariants(appDb, orgId, 'fx-od-repay-zero-residual');

    /* 2. Jan USD 40 advance voided in Feb remains excluded on Jan 31 asOfDate */
    const advPay = await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, paymentDate: '2026-01-10', currencyCode: 'USD',
      exchangeRate: '280', amountMajor: '40', paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    });

    await createSupplierBill(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-01-12', currencyCode: 'USD', exchangeRate: '280',
      allowOverbilling: false, expenseLines: [], lines: [{ productId: seed.prod.id, qty: 1, unitCostMajor: '100', taxRatePct: 0 }],
    });
    await voidSupplierPayment(appDb, { organizationId: orgId, paymentId: advPay.payment.id, voidDate: '2026-02-05', reason: 'Supplier refunded advance' });
    const janExposures = await listFxExposures(appDb, { organizationId: orgId, asOfDate: '2026-01-31' });
    const janAp = janExposures.exposures.find((e) => e.kind === 'ap_control' && e.currencyCode === 'USD');

    expect(janAp?.foreignBalance).toBe(-100);
    const janReval = await runMonthEndFxRevaluation(appDb, { organizationId: orgId, revaluationDate: '2026-01-31', reversalDate: '2026-02-01', closingRates: { USD: '300' } });

    expect(janReval.batch.entries[0]?.gainLoss).toBe(-2000);
    await assertTenantInvariants(appDb, orgId, 'ifric22-historical-void');

    /* 3. Category locked partial update preserves both fields */
    const cat = await createCategory(appDb, orgId, { name: `Cat-${suffix}` });
    const catId = cat.category?.id ?? '';

    await updateCategory(appDb, orgId, catId, { name: `CatRenamed-${suffix}` });
    const archived = await updateCategory(appDb, orgId, catId, { status: 'inactive' });

    expect(archived.category?.name).toBe(`CatRenamed-${suffix}`);
    expect(archived.category?.status).toBe('inactive');

    /* 4. Non-PKR base org stamps omitted journal lines with org base currency (JPY) */
    const jpyTenant = await bootstrapTenantOrg(adminDb, { name: `JpyOrg ${suffix}`, slug: `jpyorg-${suffix}` });

    await adminDb.update(organizations).set({ baseCurrency: 'JPY' }).where(eq(organizations.id, jpyTenant.org.id));
    await adminDb.update(accounts).set({ currencyCode: 'JPY' }).where(eq(accounts.organizationId, jpyTenant.org.id));
    const je = await withTenantTx(appDb, jpyTenant.org.id, (tx) =>
      postJournalInTx(tx, {
        organizationId: jpyTenant.org.id, branchId: jpyTenant.branch.id, voucherType: 'JN', entryDate: '2026-01-01', memo: 'JPY base test',
        lines: [
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: 5000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: 5000n },
        ],
      })
    );
    const jpyLines = await withTenantTx(appDb, jpyTenant.org.id, (tx) =>
      tx.select({ currencyCode: journalLines.currencyCode }).from(journalLines).where(and(eq(journalLines.journalEntryId, je.id), eq(journalLines.organizationId, jpyTenant.org.id)))
    );

    expect(jpyLines.every((l) => l.currencyCode === 'JPY')).toBe(true);
    await assertTenantInvariants(appDb, jpyTenant.org.id, 'non-pkr-base-org');

    /* Verify Branch B bill-created asset ignores mismatched meta.branchId and matches bill branch */
    const brB = await createBranch(appDb, orgId, { code: 'BRB2', name: 'Branch B2', isDefault: false });
    const assetBill = await createSupplierBill(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-02-10', allowOverbilling: false, lines: [],
      expenseLines: [{
        lineRole: 'fixed_asset', accountCode: NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT, description: 'UPS', amountMajor: '50000', taxRatePct: 0,
        assetMeta: { assetCode: `FAB-${suffix}`, category: 'Equipment', usefulLifeMonths: 24, depreciationMethod: 'slm', depreciationStartPolicy: 'full_month', branchId: brB.branch.id },
      }],
    });

    expect(assetBill.bill.assetsCreated).toBe(1);
    expect(usdBank.account.id).toBeTruthy();
    await assertTenantInvariants(appDb, orgId, 'bill-asset-branch-coherence');

    /* 5. Paired FXR (+2,000 Jan 31 / -2,000 Feb 5) does not block or distort Feb 2 full conversion on non-OD bank */
    await createAccount(appDb, {
      organizationId: orgId, sectionId: seed.bankSectionId, code: 'FXNOD1', name: 'USD Non-OD Bank',
      currencyCode: 'USD', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: false,
    });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXNOD1', transferDate: '2026-01-10', amountMajor: '100', exchangeRate: '280' });
    await runMonthEndFxRevaluation(appDb, { organizationId: orgId, revaluationDate: '2026-01-31', reversalDate: '2026-02-05', closingRates: { USD: '300' } });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXNOD1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-02-02', amountMajor: '100', exchangeRate: '295' });
    await assertTenantInvariants(appDb, orgId, 'paired-fxr-mid-window-conversion');

    /* 6. Sub-minor IDR 0.40 @ 0.02 (1 base minor): partial blocked cleanly, full settles to 0/0 */
    await createAccount(appDb, {
      organizationId: orgId, sectionId: seed.bankSectionId, code: 'FXIDR1', name: 'IDR OD Bank',
      currencyCode: 'IDR', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: true,
    });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXIDR1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-03-01', amountMajor: '0.40', exchangeRate: '0.02' });
    await expect(
      postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXIDR1', transferDate: '2026-03-02', amountMajor: '0.25', exchangeRate: '0.03' })
    ).rejects.toThrow(/carrying only 1 base minor unit/i);
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXIDR1', transferDate: '2026-03-03', amountMajor: '0.40', exchangeRate: '0.03' });

    const idrBill = await createSupplierBill(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-03-04', currencyCode: 'IDR', exchangeRate: '0.02',
      allowOverbilling: false, expenseLines: [], lines: [{ productId: seed.prod.id, qty: 1, unitCostMajor: '0.40', taxRatePct: 0 }],
    });

    await expect(
      recordSupplierPayment(appDb, {
        organizationId: orgId, supplierId: seed.sup.id, billId: idrBill.bill.id, paymentDate: '2026-03-05',
        currencyCode: 'IDR', exchangeRate: '0.03', amountMajor: '0.17', paymentMode: 'bank_transfer',
        bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'manual',
        manualSplits: [{ businessUnitId: seed.bu.id, amountMajor: '0.17' }],
      })
    ).rejects.toThrow(/carrying only 1 base minor unit/i);
    await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billId: idrBill.bill.id, paymentDate: '2026-03-06',
      currencyCode: 'IDR', exchangeRate: '0.03', amountMajor: '0.40', paymentMode: 'bank_transfer',
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    });
    await assertTenantInvariants(appDb, orgId, 'idr-sub-minor-full-settlement');

    /* 7. LC fundLcMargin idempotent replay does not double-post */
    const openedLc = await openLetterOfCredit(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, lcNumber: `LC-IDEM-${suffix}`,
      openDate: '2026-03-10', maturityDate: '2026-06-10', currencyCode: 'USD', exchangeRate: '280',
      amountMajor: '50', marginDepositMajor: '0', bankChargesMajor: '0', idempotencyKey: `lc-open-${suffix}`,
    });
    const fund1 = await fundLcMargin(appDb, {
      organizationId: orgId, lcId: openedLc.lc.id, date: '2026-03-11', marginDepositMajor: '1000',
      bankChargesMajor: '50', idempotencyKey: `lc-fund-${suffix}`,
    });
    const fund2 = await fundLcMargin(appDb, {
      organizationId: orgId, lcId: openedLc.lc.id, date: '2026-03-11', marginDepositMajor: '1000',
      bankChargesMajor: '50', idempotencyKey: `lc-fund-${suffix}`,
    });

    expect(fund1.replayed).toBe(false);
    expect(fund2.replayed).toBe(true);
    expect(fund2.lc.marginDeposit).toBe(1000);
    await assertTenantInvariants(appDb, orgId, 'lc-fund-margin-idempotency');

    /* 8. Standalone unpaired FXR acts as chronology barrier against backdated conversion */
    await createAccount(appDb, {
      organizationId: orgId, sectionId: seed.bankSectionId, code: 'FXST1', name: 'USD Standalone FXR Bank',
      currencyCode: 'USD', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: false,
    });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXST1', transferDate: '2026-01-01', amountMajor: '100', exchangeRate: '280' });
    await postFxRevaluation(appDb, { organizationId: orgId, accountCode: 'FXST1', currencyCode: 'USD', revaluationDate: '2026-01-31', foreignBalanceMajor: '100', closingRate: '300' });
    await expect(
      postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXST1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-01-15', amountMajor: '100', exchangeRate: '290' })
    ).rejects.toThrow(/Cannot backdate USD bank posting/);
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXST1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-02-02', amountMajor: '100', exchangeRate: '290' });
    await assertTenantInvariants(appDb, orgId, 'standalone-fxr-chronology-barrier');
  });
});
