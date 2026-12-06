import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AccountingBasis, AccountingStatementsResponse } from './accounting.types';

export interface ProfitLossPanelProps {
  basis: AccountingBasis;
  profitAndLoss: AccountingStatementsResponse['profitAndLoss'];
}

export function ProfitLossPanel({ basis, profitAndLoss }: ProfitLossPanelProps) {
  const { t } = useLocale();

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        Profit & Loss ({basis})
      </h3>
      <div className="mt-3 space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-zinc-500 dark:text-zinc-400">Net Revenue</span>
          <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
            {formatCurrency(profitAndLoss.revenue, t.currencyPrefix)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-zinc-500 dark:text-zinc-400">Cost of Goods Sold (FIFO)</span>
          <span className="font-mono-num text-rose-600 dark:text-rose-400">
            -{formatCurrency(profitAndLoss.costOfSales, t.currencyPrefix)}
          </span>
        </div>
        <div className="flex justify-between border-t border-zinc-950/10 pt-2 font-semibold dark:border-white/10">
          <span className="text-zinc-950 dark:text-white">Gross Profit</span>
          <span className="font-mono-num text-emerald-600 dark:text-emerald-400">
            {formatCurrency(profitAndLoss.grossProfit, t.currencyPrefix)}
          </span>
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-zinc-500 dark:text-zinc-400">Operating Expenses</span>
          <span className="font-mono-num text-zinc-700 dark:text-zinc-300">
            -{formatCurrency(profitAndLoss.operatingExpenses, t.currencyPrefix)}
          </span>
        </div>
        <div className="flex justify-between border-t-2 border-zinc-950 pt-2.5 text-base font-semibold dark:border-white/30">
          <span className="text-zinc-950 dark:text-white">Net Profit</span>
          <span className="font-mono-num text-emerald-600 dark:text-emerald-400">
            {formatCurrency(profitAndLoss.netProfit, t.currencyPrefix)}
          </span>
        </div>
      </div>
    </div>
  );
}
