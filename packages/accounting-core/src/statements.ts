import type { AccountCategory, AccountingBasis, MinorUnits, VoucherType } from '@tallymatic/shared';
import type { JournalEntryRecord, LedgerAccount } from './journal.js';

const CASH_BASIS_VOUCHER_TYPES = new Set<VoucherType>(['EP', 'ER', 'SR', 'VP', 'RSR', 'TRI', 'TRO']);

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
}

export function computeTrialBalance(
  entries: JournalEntryRecord[],
  accountMap: Map<string, LedgerAccount>,
  options?: StatementFilterOptions
): TrialBalanceReport {
  const basis = options?.basis ?? 'accrual';
  const totals = new Map<string, { dr: MinorUnits; cr: MinorUnits }>();

  for (const entry of entries) {
    if (entry.status !== 'posted' && entry.status !== 'reversed') {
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
      if (basis === 'cash' && !line.cashSettledAt && !CASH_BASIS_VOUCHER_TYPES.has(entry.voucherType)) {
        continue;
      }
      const current = totals.get(line.accountCode) ?? { dr: 0n, cr: 0n };
      current.dr += line.debitBaseMinor;
      current.cr += line.creditBaseMinor;
      totals.set(line.accountCode, current);
    }
  }

  let totalGrossDebitMinor = 0n;
  let totalGrossCreditMinor = 0n;
  let totalClosingDebitMinor = 0n;
  let totalClosingCreditMinor = 0n;

  const rows: TrialBalanceRow[] = [];
  for (const [code, { dr, cr }] of [...totals.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const account = accountMap.get(code) ?? {
      code,
      name: `Account ${code}`,
      category: 'asset' as AccountCategory,
    };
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
  lines: Array<{
    accountCode: string;
    accountName: string;
    category: 'income' | 'expense';
    amountMinor: MinorUnits;
  }>;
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
      lines.push({
        accountCode: row.accountCode,
        accountName: row.accountName,
        category: 'income',
        amountMinor: amount,
      });
    } else if (row.category === 'expense') {
      const amount = row.netDebitMinor - row.netCreditMinor;
      if (row.accountCode.startsWith('51')) {
        costOfSalesMinor += amount;
      } else {
        operatingExpensesMinor += amount;
      }
      lines.push({
        accountCode: row.accountCode,
        accountName: row.accountName,
        category: 'expense',
        amountMinor: amount,
      });
    }
  }

  const grossProfitMinor = revenueMinor - costOfSalesMinor;
  const netProfitMinor = grossProfitMinor - operatingExpensesMinor;

  return {
    basis: options?.basis ?? 'accrual',
    businessUnitId: options?.businessUnitId,
    revenueMinor,
    costOfSalesMinor,
    grossProfitMinor,
    operatingExpensesMinor,
    netProfitMinor,
    lines,
  };
}
