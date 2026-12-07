import { asc, eq } from 'drizzle-orm';
import {
  computeBudgetVariance,
  computeProfitAndLoss,
  computeTrialBalance,
  type LedgerAccount,
} from '@tallymatic/accounting-core';
import {
  accounts,
  bankReconciliations,
  budgets,
  businessUnits,
  interUnitClearingEntries,
  invoiceUnitSlices,
  journalEntries,
  journalLines,
  salesInvoices,
  postDatedCheques,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber, type AccountCategory } from '@tallymatic/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runTreasuryAndBudgetEngine(
  tx: TallymaticTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  if (req.engineId === 'business_unit_settlement') {
    const [unitRows, invRows, sliceRows, clearingRows] = await Promise.all([
      tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
      tx.select({ id: salesInvoices.id, docType: salesInvoices.docType, status: salesInvoices.status }).from(salesInvoices),
      tx.select().from(invoiceUnitSlices).where(eq(invoiceUnitSlices.documentType, 'SI')),
      tx.select().from(interUnitClearingEntries),
    ]);
    const activeInvIds = new Set(invRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.status !== 'draft').map((i) => i.id));
    const rows = unitRows.map((u) => {
      const slices = sliceRows.filter((s) => s.businessUnitId === u.id && activeInvIds.has(s.documentId));
      const clearingIn = clearingRows.filter((c) => c.toUnitId === u.id).reduce((a, c) => a + c.amountMinor, 0n);
      const clearingOut = clearingRows.filter((c) => c.fromUnitId === u.id).reduce((a, c) => a + c.amountMinor, 0n);

      return {
        code: u.code,
        division: u.name,
        billed: minorToNumber(slices.reduce((a, s) => a + s.originalAmountMinor, 0n)),
        collected: minorToNumber(slices.reduce((a, s) => a + s.paidAmountMinor, 0n)),
        credited: minorToNumber(slices.reduce((a, s) => a + s.creditedAmountMinor, 0n)),
        openAr: minorToNumber(slices.reduce((a, s) => a + s.remainingAmountMinor, 0n)),
        clearingDue: minorToNumber(clearingIn - clearingOut),
      };
    });

    return {
      engineId: req.engineId,
      title: 'Business Unit Settlement & Division Cash',
      presetName: req.presetName ?? 'Division Cash Collected (Realized)',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'missing_prerequisite' : 'ok',
      columns: [
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'division', label: 'Division', type: 'string' },
        { key: 'billed', label: 'Billed', type: 'number' },
        { key: 'collected', label: 'Collected', type: 'number' },
        { key: 'credited', label: 'Credited', type: 'number' },
        { key: 'openAr', label: 'Open AR', type: 'number' },
        { key: 'clearingDue', label: 'Inter-Unit Due', type: 'number' },
      ],
      rows,
      totals: { divisions: rows.length },
    };
  }

  const [acctRows, entryRows, lineRows, budgetRows, pdcRows, reconRows] = await Promise.all([
    tx.select().from(accounts).orderBy(asc(accounts.code)),
    tx.select().from(journalEntries),
    tx.select().from(journalLines),
    tx.select().from(budgets),
    tx.select().from(postDatedCheques),
    tx.select().from(bankReconciliations),
  ]);
  const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
  const catalog = new Map<string, LedgerAccount>(
    acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
  );
  const entries = assembleJournalEntries(entryRows, lineRows, codeById);

  if (req.engineId === 'budget_variance') {
    const activeBudget = budgetRows[0];

    if (!activeBudget) {
      return {
        engineId: req.engineId,
        title: 'Budget vs Actual Variance',
        presetName: req.presetName ?? 'Budget Income Statement',
        basis: req.basis,
        generatedAt: new Date().toISOString(),
        emptyReason: 'missing_prerequisite',
        nextStepHint: 'Create a fiscal budget in Projects & Budgets before running Budget Variance.',
        columns: [{ key: 'account', label: 'Account', type: 'string' }],
        rows: [],
        totals: {},
      };
    }

    const cashSettlements =
      req.basis === 'cash'
        ? await buildCashSettlementLinksTx(tx, { fromDate: activeBudget.startDate, toDate: activeBudget.endDate })
        : undefined;
    const pnl = computeProfitAndLoss(entries, catalog, {
      fromDate: activeBudget.startDate,
      toDate: activeBudget.endDate,
      businessUnitId: activeBudget.businessUnitId ?? undefined,
      projectId: activeBudget.projectId ?? undefined,
      basis: req.basis,
      cashSettlements,
    });
    const actualByCode = new Map<string, bigint>(pnl.lines.map((r) => [r.accountCode, r.amountMinor] as const));
    const variance = computeBudgetVariance(
      activeBudget.linesJson.map((l) => {
        const acct = catalog.get(l.accountCode);

        return {
          accountCode: l.accountCode,
          accountName: acct?.name ?? l.accountCode,
          category: (acct?.category === 'income' ? 'income' : 'expense') as AccountCategory,
          budgetMinor: BigInt(l.annualBudgetMinor),
          actualMinor: actualByCode.get(l.accountCode) ?? 0n,
        };
      })
    );

    return {
      engineId: req.engineId,
      title: `Budget vs Actual — ${activeBudget.name}`,
      presetName: req.presetName ?? 'Budget Income Statement',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: variance.rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'account', label: 'Account', type: 'string' },
        { key: 'budget', label: 'Budget', type: 'number' },
        { key: 'actual', label: 'Actual', type: 'number' },
        { key: 'variance', label: 'Variance', type: 'number' },
      ],
      rows: variance.rows.map((r) => ({
        code: r.accountCode,
        account: r.accountName,
        budget: minorToNumber(r.budgetMinor),
        actual: minorToNumber(r.actualMinor),
        variance: minorToNumber(r.varianceMinor),
      })),
      totals: {
        netBudget: minorToNumber(variance.netBudgetProfitMinor),
        netActual: minorToNumber(variance.netActualProfitMinor),
      },
    };
  }

  const tb = computeTrialBalance(entries, catalog, { basis: req.basis });
  const balByCode = new Map(tb.rows.map((r) => [r.accountCode, r.netDebitMinor - r.netCreditMinor]));
  const rows = acctRows
    .filter((a) => a.isBankOrCash)
    .map((a) => ({
      code: a.code,
      account: a.name,
      bookBalance: minorToNumber(balByCode.get(a.code) ?? 0n),
      pendingPdcs: pdcRows.filter(
        (p) => p.bankAccountId === a.id && (p.status === 'received' || p.status === 'presented')
      ).length,
      reconciliations: reconRows.filter((r) => r.bankAccountId === a.id).length,
    }));

  return {
    engineId: req.engineId,
    title: 'Cash, Bank & Reconciliation Suite',
    presetName: req.presetName ?? 'Bank Balances',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'account', label: 'Bank / Cash Account', type: 'string' },
      { key: 'bookBalance', label: 'Book Balance', type: 'number' },
      { key: 'pendingPdcs', label: 'Pending PDCs', type: 'number' },
      { key: 'reconciliations', label: 'Saved Reconciliations', type: 'number' },
    ],
    rows,
    totals: { accounts: rows.length },
  };
}
