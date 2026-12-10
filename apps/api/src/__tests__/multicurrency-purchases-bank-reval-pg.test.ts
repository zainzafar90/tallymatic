import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tallymatic/accounting-core';
import { accountSections, businessUnits, createDb, products, supplierBills, suppliers, withTenantTx } from '@tallymatic/db';
import { todayIsoDate } from '../infra/tenant-context.js';
import { getBankAccountLedger } from '../modules/banking/bank-activity.query.js';
import { getBankReconciliationWorkspace, saveBankReconciliation } from '../modules/banking/bank-reconciliation.service.js';
import { getBankingOverview } from '../modules/banking/banking.query.js';
import { postBankTransfer } from '../modules/banking/cash-transfer.service.js';
import { listFxExposures, runMonthEndFxRevaluation } from '../modules/fx/fx-month-end.service.js';
import { getTrialBalanceFromPg } from '../modules/ledger/accounting.query.js';
import { createAccount } from '../modules/ledger/accounts.service.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { renderSupplierBillPdf, renderSupplierPaymentPdf } from '../modules/pdf/voucher-pdf.renderer.js';
import { getSupplierBillDetail, getSupplierPaymentDetail } from '../modules/purchases/purchase-detail-and-statement.query.js';
import { voidSupplierPayment } from '../modules/purchases/purchase-void.service.js';
import { createSupplierBill } from '../modules/purchases/supplier-bill.service.js';
import { createSupplierCredit } from '../modules/purchases/supplier-credit.service.js';
import { recordSupplierPayment } from '../modules/purchases/supplier-payment.service.js';
import { getSupplierStatement } from '../modules/purchases/supplier-statement.query.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

describe.skipIf(!process.env.RUN_PG_TESTS)('Phase 1 Multi-Currency Purchases, USD Bank & Auto-Reversing FX Reval (PG 17)', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('runs full USD import bill, PKR + USD bank payments, auto-reversing month-end reval, USD bank rec, and void', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const tomorrow = addDaysIso(today, 1);
    const tenant = await bootstrapTenantOrg(adminDb, { name: `ImpCo ${suffix}`, slug: `impco-${suffix}` });
    const orgId = tenant.org.id;
    const branchId = tenant.branch.id;

    const { bankSectionId, supplierId, productId } = await withTenantTx(appDb, orgId, async (tx) => {
      const [sec] = await tx.select({ id: accountSections.id }).from(accountSections)
        .where(and(eq(accountSections.organizationId, orgId), eq(accountSections.code, '2309'))).limit(1);
      const [unit] = await tx.insert(businessUnits).values({
        organizationId: orgId, code: 'MAIN', name: 'Main Wholesale', isDefault: true, priorityRank: 1,
      }).returning({ id: businessUnits.id });
      const [sup] = await tx.insert(suppliers).values({
        organizationId: orgId, accountNumber: `SUP-${suffix}`, businessName: 'Shenzhen Displays Ltd', currencyCode: 'USD', termDays: 30,
      }).returning({ id: suppliers.id });
      const [prod] = await tx.insert(products).values({
        organizationId: orgId, code: `LCD-${suffix}`, sku: `LCD-${suffix}`, name: 'OLED Panel X', defaultBusinessUnitId: unit?.id ?? null,
        purchaseCostMinor: 350_000n, salePriceMinor: 500_000n,
      }).returning({ id: products.id });

      await postJournalInTx(tx, {
        organizationId: orgId, branchId, voucherType: 'JN', entryDate: today, memo: 'Seed PKR bank capital',
        lines: [
          { accountCode: NOMINAL_CODES.CURRENT_BANK, debitBaseMinor: 1_000_000_000n, creditBaseMinor: 0n },
          { accountCode: NOMINAL_CODES.OWNER_CAPITAL, debitBaseMinor: 0n, creditBaseMinor: 1_000_000_000n },
        ],
      });

      if (!sec || !sup || !prod) {
        throw new Error('Failed to seed fixtures');
      }

      return { bankSectionId: sec.id, supplierId: sup.id, productId: prod.id };
    });

    const usdBank = await createAccount(appDb, {
      organizationId: orgId, sectionId: bankSectionId, code: '230910', name: 'Meezan USD FCY',
      currencyCode: 'USD', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: false,
    });

    /* 1. Fund USD bank with $20,000 @ 275.00 = PKR 5,500,000 */
    await postBankTransfer(appDb, {
      organizationId: orgId, transferDate: today, fromAccountCode: NOMINAL_CODES.CURRENT_BANK,
      toAccountCode: '230910', amountMajor: '20000.00', exchangeRate: '275.00000000',
    });

    const bankingBefore = await getBankingOverview(appDb, orgId);
    const usdAcctRow = bankingBefore.bankAccounts.find((b) => b.code === '230910');

    expect(usdAcctRow?.balanceTxn).toBe(20000);
    expect(usdAcctRow?.balance).toBe(5500000);
    expect(bankingBefore.summary.fxBalances).toEqual([{ currencyCode: 'USD', totalTxn: 20000, totalBase: 5500000 }]);

    /* 2. Book $10,000 USD Supplier Bill @ 278.50 = PKR 2,785,000 */
    const createdBill = await createSupplierBill(appDb, {
      organizationId: orgId, supplierId, billDate: today, currencyCode: 'USD', exchangeRate: '278.50000000',
      shipmentRef: 'SHP-001', allowOverbilling: false,
      lines: [{ productId, qty: 1000, unitCostMajor: '10.00', taxRatePct: 0 }],
      expenseLines: [],
    });

    expect(createdBill.bill.currencyCode).toBe('USD');
    expect(createdBill.bill.totalTxnMinor).toBe('1000000');
    expect(createdBill.bill.totalMinor).toBe('278500000');

    const stmtOpen = await getSupplierStatement(appDb, orgId, supplierId);

    expect(stmtOpen.openByCurrency).toEqual([{ currencyCode: 'USD', remainingTxn: 10000, remainingBase: 2785000 }]);

    /* 3. Pay $4,000 from PKR bank @ 281.00 -> carrying 1,114,000, paid 1,124,000 => realized FX loss 10,000 */
    const pkrPay = await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId, billId: createdBill.bill.id, paymentDate: today,
      currencyCode: 'USD', exchangeRate: '281.00000000', amountMajor: '4000.00',
      paymentMode: 'bank_transfer', bankAccountCode: NOMINAL_CODES.CURRENT_BANK, allocationMode: 'pro_rata',
    });

    expect(pkrPay.payment.realizedFxGainLossMinor).toBe('-1000000');

    /* 4. Month-end auto-reversing FX revaluation @ 280.00 across USD bank ($20k) + open USD AP (-$6k) */
    const expPreview = await listFxExposures(appDb, { organizationId: orgId, asOfDate: today });

    expect(expPreview.exposures).toHaveLength(2);
    const revalBatch = await runMonthEndFxRevaluation(appDb, {
      organizationId: orgId, revaluationDate: today, reversalDate: tomorrow, closingRates: { USD: '280.00000000' },
    });

    expect(revalBatch.batch.count).toBe(2);
    const tbAtReval = await getTrialBalanceFromPg(appDb, orgId, { toDate: today });

    expect(tbAtReval.isBalanced).toBe(true);
    expect(tbAtReval.rows.find((r) => r.accountCode === NOMINAL_CODES.FX_UNREALIZED_GAIN)?.netCreditMinor).toBe(10_000_000n);
    expect(tbAtReval.rows.find((r) => r.accountCode === NOMINAL_CODES.FX_UNREALIZED_LOSS)?.netDebitMinor).toBe(900_000n);

    const tbAfterAutoRev = await getTrialBalanceFromPg(appDb, orgId, { toDate: tomorrow });

    expect(tbAfterAutoRev.rows.find((r) => r.accountCode === NOMINAL_CODES.FX_UNREALIZED_GAIN)?.netCreditMinor ?? 0n).toBe(0n);
    expect(tbAfterAutoRev.rows.find((r) => r.accountCode === NOMINAL_CODES.FX_UNREALIZED_LOSS)?.netDebitMinor ?? 0n).toBe(0n);

    /* 5. Pay remaining $6,000 from USD bank (avg 275.00 -> relieves 1,650,000 vs carrying 1,671,000 => realized FX gain 21,000) */
    const usdPay = await recordSupplierPayment(appDb, {
      organizationId: orgId, supplierId, billId: createdBill.bill.id, paymentDate: tomorrow,
      currencyCode: 'USD', amountMajor: '6000.00',
      paymentMode: 'bank_transfer', bankAccountCode: '230910', allocationMode: 'pro_rata',
    });

    expect(usdPay.payment.realizedFxGainLossMinor).toBe('2100000');

    const [paidBill] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(supplierBills).where(eq(supplierBills.id, createdBill.bill.id))
    );

    expect(paidBill?.status).toBe('paid');
    expect(paidBill?.balanceDueTxnMinor).toBe(0n);
    expect(paidBill?.balanceDueMinor).toBe(0n);

    /* 6. Reconcile USD bank in USD ($14,000) — base-only FXR lines excluded */
    const recWs = await getBankReconciliationWorkspace(appDb, { organizationId: orgId, bankAccountId: usdBank.account.id, asOfDate: tomorrow });

    expect(recWs.account.currencyCode).toBe('USD');
    expect(recWs.bookBalance).toBe(14000);
    expect(recWs.unreconciledLines.every((l) => l.voucherType !== 'FXR')).toBe(true);

    const savedRec = await saveBankReconciliation(appDb, {
      organizationId: orgId, bankAccountId: usdBank.account.id, statementDate: tomorrow,
      statementBalanceMajor: '14000.00', reconciledLineIds: recWs.unreconciledLines.map((l) => l.id),
    });

    expect(savedRec.reconciliation.difference).toBe(0);

    const usdLedger = await getBankAccountLedger(appDb, { organizationId: orgId, bankAccountId: usdBank.account.id });

    expect(usdLedger.account.currencyCode).toBe('USD');
    expect(usdLedger.endingBalance).toBe(14000);
    expect(usdLedger.rows.every((r) => r.voucherType !== 'FXR')).toBe(true);

    const [billPdfDetail, payPdfDetail] = await Promise.all([
      getSupplierBillDetail(appDb, orgId, createdBill.bill.id),
      getSupplierPaymentDetail(appDb, orgId, usdPay.payment.id),
    ]);

    expect(billPdfDetail.bill.currencyCode).toBe('USD');
    expect(payPdfDetail.payment.realizedFxGainLoss).toBe(21000);
    expect((await renderSupplierBillPdf(billPdfDetail, 'a4')).length).toBeGreaterThan(500);
    expect((await renderSupplierPaymentPdf(payPdfDetail, 'a4')).length).toBeGreaterThan(500);

    /* 7. Void USD bank payment -> restores exact $6,000 txn + 1,671,000 base; guard foreign VC + test USD opening balance */
    await voidSupplierPayment(appDb, { organizationId: orgId, paymentId: usdPay.payment.id, voidDate: tomorrow, reason: 'Test void FX payment' });
    const [restoredBill] = await withTenantTx(appDb, orgId, (tx) =>
      tx.select().from(supplierBills).where(eq(supplierBills.id, createdBill.bill.id))
    );

    expect(restoredBill?.status).toBe('partially_paid');
    expect(restoredBill?.balanceDueTxnMinor).toBe(600_000n);
    expect(restoredBill?.balanceDueMinor).toBe(167_100_000n);

    await expect(
      createSupplierCredit(appDb, { organizationId: orgId, supplierId, billId: createdBill.bill.id, creditDate: tomorrow, productId, qty: 1, taxRatePct: 0, reason: 'Blocked FX return' })
    ).rejects.toThrow(/foreign|unsupported/i);

    const usdOpeningBank = await createAccount(appDb, {
      organizationId: orgId, sectionId: bankSectionId, code: '230911', name: 'HBL USD Opening',
      currencyCode: 'USD', isBankOrCash: true, allowPaymentReceipt: true, allowOverdraft: false,
      openingBalanceMajor: '1000.00', openingExchangeRate: '275.00000000', openingDate: today,
    });
    const openBankLedger = await getBankAccountLedger(appDb, { organizationId: orgId, bankAccountId: usdOpeningBank.account.id });

    expect(openBankLedger.endingBalance).toBe(1000);
  });
});
