import { asc } from 'drizzle-orm';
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
  journalEntries,
  journalLines,
  postDatedCheques,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber, resolveReportVariant, type AccountCategory } from '@tallymatic/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import { maskJournalEntriesForCost } from '../ledger/cost-mask.helper.js';
import { runBusinessUnitSettlementReportTx } from './engines-treasury-units.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runTreasuryAndBudgetEngine(
  tx: TallymaticTx,
  req: ReportRunRequest,
  hideCost = false
): Promise<ReportExecutionResult> {
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (req.engineId === 'business_unit_settlement') {
    return runBusinessUnitSettlementReportTx(tx, req, variant, hideCost);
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
        hintCode: 'budget_setup',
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
      titleParams: { budget: activeBudget.name },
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

  if (variant === 'pdc_register') {
    const acctNameById = new Map(acctRows.map((a) => [a.id, `${a.code} · ${a.name}`]));
    const visiblePdcs = hideCost ? pdcRows.filter((p) => p.direction === 'PDCR') : pdcRows;
    const rows = visiblePdcs.map((p) => ({
      chequeNumber: p.chequeNumber,
      direction: p.direction === 'PDCR' ? 'Customer PDC (In)' : 'Supplier PDC (Out)',
      issuingBank: p.issuingBankName,
      depositAccount: acctNameById.get(p.bankAccountId) ?? 'Bank',
      chequeDate: p.chequeDate,
      depositDate: p.depositDate,
      amount: minorToNumber(p.amountMinor),
      status: p.status,
    }));

    return {
      engineId: req.engineId,
      title: 'Post-Dated Cheques Register',
      presetName: req.presetName ?? 'Post-Dated Cheques',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'chequeNumber', label: 'Cheque #', type: 'string' },
        { key: 'direction', label: 'Direction', type: 'string' },
        { key: 'issuingBank', label: 'Issuing Bank', type: 'string' },
        { key: 'depositAccount', label: 'Deposit Account', type: 'string' },
        { key: 'chequeDate', label: 'Cheque Date', type: 'string' },
        { key: 'depositDate', label: 'Deposit Date', type: 'string' },
        { key: 'amount', label: 'Amount', type: 'number' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { cheques: rows.length },
    };
  }

  const tb = computeTrialBalance(hideCost ? maskJournalEntriesForCost(entries) : entries, catalog, { basis: req.basis });
  const balByCode = new Map(tb.rows.map((r) => [r.accountCode, r.netDebitMinor - r.netCreditMinor]));
  const visiblePdcs = hideCost ? pdcRows.filter((p) => p.direction === 'PDCR') : pdcRows;
  const rows = acctRows
    .filter((a) => a.isBankOrCash)
    .map((a) => ({
      code: a.code,
      account: a.name,
      bookBalance: minorToNumber(balByCode.get(a.code) ?? 0n),
      pendingPdcs: visiblePdcs.filter(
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
