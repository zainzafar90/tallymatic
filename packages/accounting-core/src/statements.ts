import type { AccountCategory, AccountingBasis, MinorUnits, VoucherType } from '@tezaccount/shared';
import {
  addAccountTotals,
  applySettledCashLines,
  type CashBasisSettlementLink,
} from './cash-basis-scaler.js';
import type { JournalEntryRecord, LedgerAccount } from './journal.js';

export type { CashBasisSettlementLink, UnitCashSettlementRatio } from './cash-basis-scaler.js';

export const CASH_BASIS_VOUCHER_TYPES = new Set<VoucherType>([
  'EP',
  'ER',
  'SR',
  'VP',
  'VPW',
  'RSR',
  'TRI',
  'TRO',
]);

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  category: AccountCategory;
  grossDebitMinor: MinorUnits;
  grossCreditMinor: MinorUnits;
  netDebitMinor: MinorUnits;
  netCreditMinor: MinorUnits;
}

export interface TrialBalanceReport {
  basis: AccountingBasis;
  rows: TrialBalanceRow[];
  totalGrossDebitMinor: MinorUnits;
  totalGrossCreditMinor: MinorUnits;
  totalClosingDebitMinor: MinorUnits;
  totalClosingCreditMinor: MinorUnits;
  isBalanced: boolean;
}

export interface StatementFilterOptions {
  basis?: AccountingBasis;
  fromDate?: string;
  toDate?: string;
  businessUnitId?: string;
  projectId?: string;
  cashSettlements?: CashBasisSettlementLink[];
}

export function computeTrialBalance(
  entries: JournalEntryRecord[],
  accountMap: Map<string, LedgerAccount>,
  options?: StatementFilterOptions
): TrialBalanceReport {
  const basis = options?.basis ?? 'accrual';
  const totals = new Map<string, { dr: MinorUnits; cr: MinorUnits }>();
  const settlementMap = new Map(
    (options?.cashSettlements ?? []).map((item) => [item.journalEntryId, item])
  );

  for (const entry of entries) {
    if (entry.status !== 'posted' && entry.status !== 'reversed') {
      continue;
    }

    const settlement = basis === 'cash' ? settlementMap.get(entry.id) : undefined;

    if (settlement && settlement.totalMinor > 0n && settlement.settledMinor > 0n) {
      /* Cash-basis settlements are already scoped to receipt dates in range */
      applySettledCashLines(entry.lines, settlement, totals, options?.businessUnitId, options?.projectId);
      continue;
    }

    if (options?.fromDate && entry.entryDate < options.fromDate) {
      continue;
    }

    if (options?.toDate && entry.entryDate > options.toDate) {
      continue;
    }

    for (const line of entry.lines) {
      if (options?.businessUnitId && line.businessUnitId !== options.businessUnitId) {
        continue;
      }

      if (options?.projectId && line.projectId !== options.projectId) {
        continue;
      }

      if (basis === 'accrual' || line.cashSettledAt || CASH_BASIS_VOUCHER_TYPES.has(entry.voucherType)) {
        addAccountTotals(totals, line.accountCode, line.debitBaseMinor, line.creditBaseMinor);
      }
    }
  }

  let totalGrossDebitMinor = 0n;
  let totalGrossCreditMinor = 0n;
  let totalClosingDebitMinor = 0n;
  let totalClosingCreditMinor = 0n;
  const rows: TrialBalanceRow[] = [];

  for (const [code, { dr, cr }] of [...totals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const account = accountMap.get(code) ?? { code, name: `Account ${code}`, category: 'asset' as AccountCategory };
    const net = dr - cr;
    const netDebitMinor = net > 0n ? net : 0n;
    const netCreditMinor = net < 0n ? -net : 0n;

    totalGrossDebitMinor += dr;
    totalGrossCreditMinor += cr;
    totalClosingDebitMinor += netDebitMinor;
    totalClosingCreditMinor += netCreditMinor;

    rows.push({
      accountCode: code,
      accountName: account.name,
      category: account.category,
      grossDebitMinor: dr,
      grossCreditMinor: cr,
      netDebitMinor,
      netCreditMinor,
    });
  }

  return {
    basis,
    rows,
    totalGrossDebitMinor,
    totalGrossCreditMinor,
    totalClosingDebitMinor,
    totalClosingCreditMinor,
    isBalanced:
      totalGrossDebitMinor === totalGrossCreditMinor &&
      totalClosingDebitMinor === totalClosingCreditMinor,
  };
}

export interface ProfitAndLossReport {
  basis: AccountingBasis;
  businessUnitId?: string;
  revenueMinor: MinorUnits;
  costOfSalesMinor: MinorUnits;
  grossProfitMinor: MinorUnits;
  operatingExpensesMinor: MinorUnits;
  netProfitMinor: MinorUnits;
  lines: Array<{ accountCode: string; accountName: string; category: 'income' | 'expense'; amountMinor: MinorUnits }>;
}

export function computeProfitAndLoss(
  entries: JournalEntryRecord[],
  accountMap: Map<string, LedgerAccount>,
  options?: StatementFilterOptions
): ProfitAndLossReport {
  const tb = computeTrialBalance(entries, accountMap, options);
  let revenueMinor = 0n;
  let costOfSalesMinor = 0n;
  let operatingExpensesMinor = 0n;
  const lines: ProfitAndLossReport['lines'] = [];

  for (const row of tb.rows) {
    if (row.category === 'income') {
      const amount = row.netCreditMinor - row.netDebitMinor;

      revenueMinor += amount;
      lines.push({ accountCode: row.accountCode, accountName: row.accountName, category: 'income', amountMinor: amount });
    } else if (row.category === 'expense') {
      const amount = row.netDebitMinor - row.netCreditMinor;

      if (row.accountCode.startsWith('51')) {
        costOfSalesMinor += amount;
      } else {
        operatingExpensesMinor += amount;
      }

      lines.push({ accountCode: row.accountCode, accountName: row.accountName, category: 'expense', amountMinor: amount });
    }
  }

  return {
    basis: options?.basis ?? 'accrual',
    businessUnitId: options?.businessUnitId,
    revenueMinor,
    costOfSalesMinor,
    grossProfitMinor: revenueMinor - costOfSalesMinor,
    operatingExpensesMinor,
    netProfitMinor: revenueMinor - costOfSalesMinor - operatingExpensesMinor,
    lines,
  };
}
