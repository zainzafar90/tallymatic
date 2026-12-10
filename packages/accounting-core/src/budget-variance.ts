import type { AccountCategory, MinorUnits } from '@tezaccount/shared';

export interface BudgetLineInput {
  accountCode: string;
  accountName: string;
  category: AccountCategory;
  budgetMinor: MinorUnits;
  actualMinor: MinorUnits;
}

export interface BudgetVarianceRow {
  accountCode: string;
  accountName: string;
  category: AccountCategory;
  budgetMinor: MinorUnits;
  actualMinor: MinorUnits;
  varianceMinor: MinorUnits;
  utilizationPct: number;
  favorable: boolean;
}

export interface BudgetVarianceSummary {
  rows: BudgetVarianceRow[];
  totalBudgetIncomeMinor: MinorUnits;
  totalActualIncomeMinor: MinorUnits;
  totalBudgetExpenseMinor: MinorUnits;
  totalActualExpenseMinor: MinorUnits;
  netBudgetProfitMinor: MinorUnits;
  netActualProfitMinor: MinorUnits;
}

/* Income actual >= budget is favorable */
export function computeBudgetVariance(lines: BudgetLineInput[]): BudgetVarianceSummary {
  let totalBudgetIncomeMinor = 0n;
  let totalActualIncomeMinor = 0n;
  let totalBudgetExpenseMinor = 0n;
  let totalActualExpenseMinor = 0n;

  const rows: BudgetVarianceRow[] = lines.map((line) => {
    const isIncome = line.category === 'income';
    const varianceMinor = isIncome ? line.actualMinor - line.budgetMinor : line.budgetMinor - line.actualMinor;
    const utilizationPct =
      line.budgetMinor > 0n
        ? Number(((Number(line.actualMinor) / Number(line.budgetMinor)) * 100).toFixed(2))
        : 0;

    if (isIncome) {
      totalBudgetIncomeMinor += line.budgetMinor;
      totalActualIncomeMinor += line.actualMinor;
    } else if (line.category === 'expense') {
      totalBudgetExpenseMinor += line.budgetMinor;
      totalActualExpenseMinor += line.actualMinor;
    }

    return {
      accountCode: line.accountCode,
      accountName: line.accountName,
      category: line.category,
      budgetMinor: line.budgetMinor,
      actualMinor: line.actualMinor,
      varianceMinor,
      utilizationPct,
      favorable: varianceMinor >= 0n,
    };
  });

  return {
    rows,
    totalBudgetIncomeMinor,
    totalActualIncomeMinor,
    totalBudgetExpenseMinor,
    totalActualExpenseMinor,
    netBudgetProfitMinor: totalBudgetIncomeMinor - totalBudgetExpenseMinor,
    netActualProfitMinor: totalActualIncomeMinor - totalActualExpenseMinor,
  };
}
