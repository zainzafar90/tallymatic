import { asc } from 'drizzle-orm';
import {
  CASH_BASIS_VOUCHER_TYPES,
  computeProfitAndLoss,
  computeTrialBalance,
  type LedgerAccount,
} from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import { minorToNumber, type AccountCategory, type VoucherType } from '@tallymatic/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runFinancialStatementsEngine(
  tx: TallymaticTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const [acctRows, entryRows, lineRows] = await Promise.all([
    tx.select().from(accounts).orderBy(asc(accounts.code)),
    tx.select().from(journalEntries),
    tx.select().from(journalLines),
  ]);
  const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
  const nameById = new Map(acctRows.map((a) => [a.id, a.name]));

  if (req.engineId === 'ledger_activity') {
    const entryById = new Map(entryRows.map((e) => [e.id, e]));
    const rows = lineRows
      .filter((l) => {
        const je = entryById.get(l.journalEntryId);

        if (!je || (je.status !== 'posted' && je.status !== 'reversed')) {
          return false;
        }

        if (req.basis === 'cash' && !l.cashSettledAt && !CASH_BASIS_VOUCHER_TYPES.has(je.voucherType as VoucherType)) {
          return false;
        }

        if (req.fromDate && je.entryDate < req.fromDate) {
          return false;
        }

        if (req.toDate && je.entryDate > req.toDate) {
          return false;
        }

        if (req.businessUnitId && l.businessUnitId !== req.businessUnitId) {
          return false;
        }

        if (req.projectId && l.projectId !== req.projectId) {
          return false;
        }

        return true;
      })
      .map((l) => {
        const je = entryById.get(l.journalEntryId);

        return {
          date: je?.entryDate ?? '',
          voucher: je?.voucherNo ?? '',
          code: codeById.get(l.accountId) ?? '',
          account: nameById.get(l.accountId) ?? '',
          description: l.description ?? je?.memo ?? '',
          debit: minorToNumber(l.debitBaseMinor),
          credit: minorToNumber(l.creditBaseMinor),
        };
      });

    return {
      engineId: req.engineId,
      title: 'General Ledger & Journal Day Book',
      presetName: req.presetName ?? 'Nominal Activities',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      nextStepHint: rows.length === 0 ? 'Widen the date filter or post a voucher to populate ledger activity.' : undefined,
      columns: [
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'voucher', label: 'Voucher', type: 'string' },
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'account', label: 'Account', type: 'string' },
        { key: 'description', label: 'Description', type: 'string' },
        { key: 'debit', label: 'Debit', type: 'number' },
        { key: 'credit', label: 'Credit', type: 'number' },
      ],
      rows,
      totals: { lines: rows.length },
    };
  }

  const catalog = new Map<string, LedgerAccount>(
    acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
  );
  const entries = assembleJournalEntries(entryRows, lineRows, codeById);
  const cashSettlements =
    req.basis === 'cash'
      ? await buildCashSettlementLinksTx(tx, { fromDate: req.fromDate, toDate: req.toDate })
      : undefined;
  const filter = {
    basis: req.basis,
    fromDate: req.fromDate,
    toDate: req.toDate,
    businessUnitId: req.businessUnitId,
    projectId: req.projectId,
    cashSettlements,
  };
  const preset = req.presetName ?? 'Trial Balance';
  const lower = preset.toLowerCase();

  if (lower.includes('profit') || lower.includes('income')) {
    const pnl = computeProfitAndLoss(entries, catalog, filter);
    const rows = pnl.lines.map((r) => ({
      section: r.category === 'income' ? 'Income' : 'Expense',
      code: r.accountCode,
      account: r.accountName,
      amount: minorToNumber(r.amountMinor),
    }));

    return {
      engineId: req.engineId,
      title: `Profit & Loss (${req.basis})`,
      presetName: preset,
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'section', label: 'Section', type: 'string' },
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'account', label: 'Account', type: 'string' },
        { key: 'amount', label: 'Amount', type: 'number' },
      ],
      rows,
      totals: {
        revenue: minorToNumber(pnl.revenueMinor),
        expenses: minorToNumber(pnl.costOfSalesMinor + pnl.operatingExpensesMinor),
        netProfit: minorToNumber(pnl.netProfitMinor),
      },
    };
  }

  const tb = computeTrialBalance(entries, catalog, filter);

  if (lower.includes('balance sheet')) {
    const bsFilter = { ...filter, fromDate: undefined };
    const bsTb = computeTrialBalance(entries, catalog, bsFilter);
    const pnl = computeProfitAndLoss(entries, catalog, bsFilter);
    const bsRows = bsTb.rows
      .filter((r) => r.category === 'asset' || r.category === 'liability' || r.category === 'equity')
      .map((r) => {
        const bal = r.category === 'asset' ? r.netDebitMinor - r.netCreditMinor : r.netCreditMinor - r.netDebitMinor;

        return { group: r.category.toUpperCase(), code: r.accountCode, account: r.accountName, balance: minorToNumber(bal) };
      });
    const assetsTotal = bsTb.rows.filter((r) => r.category === 'asset').reduce((a, r) => a + r.netDebitMinor - r.netCreditMinor, 0n);
    const liabEqTotal =
      bsTb.rows.filter((r) => r.category === 'liability' || r.category === 'equity').reduce((a, r) => a + r.netCreditMinor - r.netDebitMinor, 0n) +
      pnl.netProfitMinor;

    return {
      engineId: req.engineId,
      title: `Balance Sheet (${req.basis})`,
      presetName: preset,
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: bsRows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'group', label: 'Group', type: 'string' },
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'account', label: 'Account', type: 'string' },
        { key: 'balance', label: 'Balance', type: 'number' },
      ],
      rows: [
        ...bsRows,
        { group: 'EQUITY', code: 'CY-PNL', account: 'Current Period Net Profit / (Loss)', balance: minorToNumber(pnl.netProfitMinor) },
      ],
      totals: { assets: minorToNumber(assetsTotal), liabilitiesAndEquity: minorToNumber(liabEqTotal), balanced: assetsTotal === liabEqTotal ? 'Yes' : 'No' },
    };
  }

  const rows = tb.rows.map((r) => ({
    code: r.accountCode,
    account: r.accountName,
    category: r.category,
    debit: minorToNumber(r.netDebitMinor),
    credit: minorToNumber(r.netCreditMinor),
  }));

  return {
    engineId: req.engineId,
    title: `Trial Balance (${req.basis})`,
    presetName: preset,
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'account', label: 'Account', type: 'string' },
      { key: 'category', label: 'Category', type: 'string' },
      { key: 'debit', label: 'Debit', type: 'number' },
      { key: 'credit', label: 'Credit', type: 'number' },
    ],
    rows,
    totals: {
      debit: minorToNumber(tb.totalClosingDebitMinor),
      credit: minorToNumber(tb.totalClosingCreditMinor),
      balanced: tb.isBalanced ? 'Balanced' : 'Unbalanced',
    },
  };
}
