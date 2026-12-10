import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { accounts, businessUnits, createDb, customers, fxRevaluations, products, suppliers, withTenantTx } from '@tezaccount/db';
import { postBankTransfer } from '../modules/banking/cash-transfer.service.js';
import { postContraPayment } from '../modules/banking/contra-payment.service.js';
import { createPdc, transitionPdc } from '../modules/banking/pdc.service.js';
import { disposeFixedAsset } from '../modules/fixed-assets/disposal.service.js';
import { registerFixedAsset, runMonthlyDepreciation } from '../modules/fixed-assets/fixed-asset.service.js';
import { listFxExposures, runMonthEndFxRevaluation } from '../modules/fx/fx-month-end.service.js';
import { upsertExchangeRate } from '../modules/fx/fx-rate.service.js';
import { createAccount } from '../modules/ledger/accounts.service.js';
import { reverseJournalEntry } from '../modules/ledger/journal-reversal.service.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { cancelLc, settleLc, utilizeLc } from '../modules/manufacturing/lc-lifecycle.service.js';
import { openLetterOfCredit } from '../modules/manufacturing/lc.service.js';
import { createBranch } from '../modules/masters/entity-crud.service.js';
import { createSupplierBill } from '../modules/purchases/supplier-bill.service.js';
import { createSupplierCredit } from '../modules/purchases/supplier-credit.service.js';
import { recordSupplierPayment } from '../modules/purchases/supplier-payment.service.js';
import { createCombinedInvoice } from '../modules/sales/combined-invoice.service.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tezaccount_admin@127.0.0.1:5435/tezaccount';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tezaccount_app:tezaccount_app_dev@127.0.0.1:5435/tezaccount';

describe.skipIf(!process.env.RUN_PG_TESTS)('Deterministic Multi-Workflow Accounting State Evaluator (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('preserves every ledger, subledger, FX, LC, inventory, and per-branch asset invariant across all critical workflows', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const tenant = await bootstrapTenantOrg(adminDb, { name: `EvalOrg ${suffix}`, slug: `eval-${suffix}` });
    const orgId = tenant.org.id;
    const branchId = tenant.branch.id;
    const seed = await withTenantTx(appDb, orgId, async (tx) => {
      await postJournalInTx(tx, {
        organizationId: orgId, branchId, voucherType: 'JN', entryDate: '2026-01-01',
        memo: 'Seed opening bank & cash',
        lines: [
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: 500_000_000n, creditBaseMinor: 0n, cashSettledAt: '2026-01-01T00:00:00.000Z' },
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitBaseMinor: 100_000_000n, creditBaseMinor: 0n, cashSettledAt: '2026-01-01T00:00:00.000Z' },
          { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: 600_000_000n },
        ],
      });
      const existingUnits = await tx.select().from(businessUnits).where(eq(businessUnits.organizationId, orgId));
      const bu1 = existingUnits[0] ?? (await tx.insert(businessUnits).values({ organizationId: orgId, code: 'MAIN', name: 'Main Division', isDefault: true, priorityRank: 1 }).returning())[0];
      const [bu2] = await tx.insert(businessUnits).values({ organizationId: orgId, code: 'DIVB', name: 'Division B', colorHex: '#0284C7', priorityRank: 20 }).returning();
      const [sup] = await tx.insert(suppliers).values({ organizationId: orgId, accountNumber: `S-${suffix}`, businessName: 'Global Vendor', termDays: 30 }).returning();

      if (!bu1 || !bu2 || !sup) {
        throw new Error('Seed units/supplier failed');
      }

      const [cust] = await tx.insert(customers).values({ organizationId: orgId, accountNumber: `C-${suffix}`, businessName: 'Global Vendor', linkedSupplierId: sup.id, creditLimitMinor: 100_000_000n }).returning();
      const [p1] = await tx.insert(products).values({ organizationId: orgId, code: `P1-${suffix}`, name: 'OLED Panel', productType: 'stock', defaultBusinessUnitId: bu1.id, purchaseCostMinor: 100_000n, salePriceMinor: 150_000n }).returning();
      const [p2] = await tx.insert(products).values({ organizationId: orgId, code: `P2-${suffix}`, name: 'Power IC', productType: 'stock', defaultBusinessUnitId: bu2.id, purchaseCostMinor: 50_000n, salePriceMinor: 80_000n }).returning();
      const [bankRow] = await tx.select({ sectionId: accounts.sectionId }).from(accounts).where(eq(accounts.code, NOMINAL_CODES.CURRENT_BANK)).limit(1);

      if (!cust || !p1 || !p2) {
        throw new Error('Seed customer/products failed');
      }

      return { bu1, bu2, sup, cust, p1, p2, bankSectionId: bankRow?.sectionId ?? '' };
    });

    await assertTenantInvariants(appDb, orgId, '0-seed');

    /* 1. PKR bill to full supplier credit */
    const billBase = { allowOverbilling: false, expenseLines: [] };
    const pkrBill1 = await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-01-10',
      lines: [{ productId: seed.p1.id, qty: 2, unitCostMajor: '1000', taxRatePct: 0 }],
    });

    await createSupplierCredit(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billId: pkrBill1.bill.id, creditDate: '2026-01-12',
      productId: seed.p1.id, qty: 2, taxRatePct: 0, reason: 'Full return',
    });
    await assertTenantInvariants(appDb, orgId, '1-pkr-full-credit');

    /* 2. PKR bill and invoice full contra */
    await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-01-15',
      lines: [{ productId: seed.p1.id, qty: 3, unitCostMajor: '1000', taxRatePct: 0 }],
    });
    await createCombinedInvoice(appDb, {
      organizationId: orgId, customerId: seed.cust.id, invoiceDate: '2026-01-16',
      lines: [{ productId: seed.p1.id, qty: 2, unitPriceMajor: '1500', taxRatePct: 0 }],
    });

    await postContraPayment(appDb, {
      organizationId: orgId, customerId: seed.cust.id, supplierId: seed.sup.id,
      contraDate: '2026-01-18', amountMajor: '3000', reference: 'CONTRA-EVAL',
    });
    await assertTenantInvariants(appDb, orgId, '2-pkr-full-contra');

    /* 3. Mixed currency bills with PKR PDC */
    await upsertExchangeRate(appDb, { organizationId: orgId, currencyCode: 'USD', effectiveDate: '2026-02-01', rateToBase: '280.00', source: 'manual' });
    await upsertExchangeRate(appDb, { organizationId: orgId, currencyCode: 'JPY', effectiveDate: '2026-02-01', rateToBase: '1.85', source: 'manual' });
    await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-02-02', currencyCode: 'USD', exchangeRate: '280',
      lines: [{ productId: seed.p1.id, qty: 1, unitCostMajor: '100', taxRatePct: 0 }],
    });
    await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-02-03',
      lines: [{ productId: seed.p1.id, qty: 1, unitCostMajor: '2500', taxRatePct: 0 }],
    });
    const pdc = await createPdc(appDb, {
      organizationId: orgId, direction: 'PDCP', partyId: seed.sup.id, chequeNumber: `CHQ-${suffix}`,
      issuingBankName: 'HBL', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, chequeDate: '2026-02-04', depositDate: '2026-02-05', amountMajor: '2500',
    });

    await transitionPdc(appDb, { organizationId: orgId, pdcId: pdc.pdc.id, event: 'PRESENT', actionDate: '2026-02-05', allocationMode: 'pro_rata' });
    await transitionPdc(appDb, { organizationId: orgId, pdcId: pdc.pdc.id, event: 'CLEAR', actionDate: '2026-02-05', allocationMode: 'pro_rata' });
    await assertTenantInvariants(appDb, orgId, '3-pdc-pkr-currency-filter');

    /* 4. JPY zero-dp bank, bill, WHT payment */
    await createAccount(appDb, { organizationId: orgId, sectionId: seed.bankSectionId, code: 'FXJPY1', name: 'JPY Bank', currencyCode: 'JPY', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: false });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXJPY1', transferDate: '2026-02-10', amountMajor: '10000', exchangeRate: '1.85' });
    const jpyBill = await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-02-11', currencyCode: 'JPY', exchangeRate: '1.90',
      lines: [{ productId: seed.p1.id, qty: 1, unitCostMajor: '10000', taxRatePct: 0 }],
    });

    await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billId: jpyBill.bill.id, paymentDate: '2026-02-12',
      currencyCode: 'JPY', amountMajor: '9500', whtMajor: '500', paymentMode: 'bank_transfer', bankAccountCode: 'FXJPY1', allocationMode: 'pro_rata',
    });
    await assertTenantInvariants(appDb, orgId, '4-jpy-zero-dp-wht');

    /* 5. Multi-BU USD bill, manual pay, LC */
    const multiUsdBill = await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-02-15', currencyCode: 'USD', exchangeRate: '280.33',
      lines: [
        { productId: seed.p1.id, qty: 1, unitCostMajor: '33.33', taxRatePct: 0 },
        { productId: seed.p2.id, qty: 1, unitCostMajor: '66.67', taxRatePct: 0 },
      ],
    });

    await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, billId: multiUsdBill.bill.id, paymentDate: '2026-02-16',
      currencyCode: 'USD', exchangeRate: '281.00', amountMajor: '40.00', paymentMode: 'bank_transfer',
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'manual',
      manualSplits: [{ businessUnitId: seed.bu1.id, amountMajor: '13.33' }, { businessUnitId: seed.bu2.id, amountMajor: '26.67' }],
    });
    const lc1 = await openLetterOfCredit(appDb, {
      organizationId: orgId, lcNumber: `LC1-${suffix}`, supplierId: seed.sup.id, linkedBillId: multiUsdBill.bill.id,
      currencyCode: 'USD', amountMajor: '60.00', exchangeRate: '280.33', marginDepositMajor: '1000',
      openDate: '2026-02-17', maturityDate: '2026-03-17',
    });

    await utilizeLc(appDb, { organizationId: orgId, lcId: lc1.lc.id, date: '2026-02-18' });
    await settleLc(appDb, { organizationId: orgId, lcId: lc1.lc.id, settledDate: '2026-02-20', settlementRate: '282.50', bankChargesMajor: '250' });
    const lc2 = await openLetterOfCredit(appDb, {
      organizationId: orgId, lcNumber: `LC2-${suffix}`, supplierId: seed.sup.id,
      currencyCode: 'USD', amountMajor: '50.00', exchangeRate: '280', marginDepositMajor: '500',
      openDate: '2026-02-21', maturityDate: '2026-04-21',
    });
    const cancel1 = await cancelLc(appDb, { organizationId: orgId, lcId: lc2.lc.id, cancelDate: '2026-02-22', reason: 'Supplier withdrew', idempotencyKey: `lc-cancel-${suffix}` });
    const cancel2 = await cancelLc(appDb, { organizationId: orgId, lcId: lc2.lc.id, cancelDate: '2026-02-22', reason: 'Supplier withdrew', idempotencyKey: `lc-cancel-${suffix}` });

    expect(cancel1.replayed).toBe(false);
    expect(cancel2.replayed).toBe(true);
    await assertTenantInvariants(appDb, orgId, '5-multi-bu-usd-lc');

    /* 6. USD advance, reval, overdraft, backdate guard */
    await createAccount(appDb, { organizationId: orgId, sectionId: seed.bankSectionId, code: 'FXUSD1', name: 'USD Overdraft Bank', currencyCode: 'USD', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: true });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: NOMINAL_CODES.CURRENT_BANK, toAccountCode: 'FXUSD1', transferDate: '2026-03-05', amountMajor: '50', exchangeRate: '280' });
    await postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXUSD1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-03-10', amountMajor: '80', exchangeRate: '285' });
    await expect(
      postBankTransfer(appDb, { organizationId: orgId, fromAccountCode: 'FXUSD1', toAccountCode: NOMINAL_CODES.CURRENT_BANK, transferDate: '2026-03-08', amountMajor: '10', exchangeRate: '282' })
    ).rejects.toThrow(/Cannot backdate USD bank posting/);

    await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId: seed.sup.id, paymentDate: '2026-03-15',
      currencyCode: 'USD', exchangeRate: '285', amountMajor: '150', paymentMode: 'bank_transfer',
      bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    });
    await createSupplierBill(appDb, {
      ...billBase, organizationId: orgId, supplierId: seed.sup.id, billDate: '2026-03-20', currencyCode: 'USD', exchangeRate: '282',
      lines: [{ productId: seed.p1.id, qty: 1, unitCostMajor: '80', taxRatePct: 0 }],
    });
    const expPreview = await listFxExposures(appDb, { organizationId: orgId, asOfDate: '2026-03-31' });
    const apExp = expPreview.exposures.find((e) => e.kind === 'ap_control' && e.currencyCode === 'USD');

    expect(apExp?.foreignBalance).toBe(-80);
    const revRun1 = await runMonthEndFxRevaluation(appDb, { organizationId: orgId, revaluationDate: '2026-03-31', reversalDate: '2026-04-01', closingRates: { USD: '290.00' } });
    const revRun2 = await runMonthEndFxRevaluation(appDb, { organizationId: orgId, revaluationDate: '2026-03-31', reversalDate: '2026-04-01', closingRates: { USD: '290.00' } });

    expect(revRun1.batch.count).toBeGreaterThan(0);
    expect(revRun2.batch.count).toBe(0);
    const [fxrRow] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select({ journalEntryId: fxRevaluations.journalEntryId }).from(fxRevaluations).where(eq(fxRevaluations.organizationId, orgId)).limit(1)
    );

    expect(fxrRow?.journalEntryId).toBeTruthy();
    await expect(reverseJournalEntry(appDb, { organizationId: orgId, journalId: fxrRow?.journalEntryId ?? '', reversalDate: '2026-04-02', reason: 'Break pair' })).rejects.toThrow(/cannot be reversed directly/);
    await assertTenantInvariants(appDb, orgId, '6-fx-advance-reval-overdraft');

    /* 7. Branch B fixed asset lifecycle */
    const brB = await createBranch(appDb, orgId, { code: 'BRB', name: 'Branch B', isDefault: false });
    const fa = await registerFixedAsset(appDb, {
      organizationId: orgId, branchId: brB.branch.id, assetCode: `FA-${suffix}`, name: 'Branch B Server',
      category: 'Computers & IT', acquisitionDate: '2026-04-01', costMajor: '120000', salvageMajor: '0',
      usefulLifeMonths: 12, depreciationMethod: 'slm', depreciationStartPolicy: 'full_month', wdvRatePct: 0, capitalizeInLedger: true,
    });

    await runMonthlyDepreciation(appDb, { organizationId: orgId, periodYm: '2026-04', runDate: '2026-04-30' });
    await disposeFixedAsset(appDb, { organizationId: orgId, fixedAssetId: fa.asset.id, disposalDate: '2026-05-01', proceedsMajor: '115000', notes: 'Upgraded' });
    await assertTenantInvariants(appDb, orgId, '7-branch-b-fixed-asset-disposal');
  });
});
