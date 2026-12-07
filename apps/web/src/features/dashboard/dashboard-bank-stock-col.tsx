import { ArrowRight } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import type { NavigateFn, StockFilterValue } from '../../app/nav-items';
import type { StockHealthSummary } from './dashboard.api';

export interface DashboardBankStockColProps {
  bankBalances: Array<{ code: string; name: string; balance: number }>;
  stockHealth: StockHealthSummary;
  stockValuation: number;
  currencyPrefix: string;
  onNavigate: NavigateFn;
}

export function DashboardBankStockCol({
  bankBalances,
  stockHealth,
  stockValuation,
  currencyPrefix,
  onNavigate,
}: DashboardBankStockColProps) {
  const buckets: Array<{ label: string; filter: StockFilterValue; val: number; cls: string }> = [
    { label: 'In Stock', filter: 'in_stock', val: stockHealth.inStock, cls: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Low Stock', filter: 'low_stock', val: stockHealth.lowStock, cls: 'text-amber-600 dark:text-amber-400' },
    { label: 'Out of Stock', filter: 'out_of_stock', val: stockHealth.outOfStock, cls: 'text-rose-600 dark:text-rose-400' },
    { label: 'Oversold', filter: 'oversold', val: stockHealth.oversold, cls: 'text-indigo-600 dark:text-indigo-400' },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Bank &amp; Cash Balances</h3>
          <button
            type="button"
            onClick={() => onNavigate('banking')}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
          >
            Banking <ArrowRight className="size-3 rtl:rotate-180" />
          </button>
        </div>
        <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {bankBalances.map((b) => (
            <button
              key={b.code}
              type="button"
              onClick={() => onNavigate('banking')}
              className="flex w-full cursor-pointer items-center justify-between rounded px-1 py-2 text-xs hover:bg-zinc-50 dark:hover:bg-white/5"
            >
              <span className="truncate text-zinc-700 dark:text-zinc-300">{b.name}</span>
              <span className={`font-mono-num font-semibold ${b.balance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-950 dark:text-white'}`}>
                {formatCurrency(b.balance, currencyPrefix)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Products</h3>
          <span className="font-mono-num text-xs text-zinc-500">
            Value {formatCurrency(stockValuation, currencyPrefix)}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
          {buckets.map((st) => (
            <button
              key={st.label}
              type="button"
              onClick={() => onNavigate('inventory-products', { stockFilter: st.filter })}
              className="flex cursor-pointer items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 hover:bg-zinc-100 dark:bg-white/[3%] dark:hover:bg-white/[6%]"
            >
              <span className="text-zinc-600 dark:text-zinc-400">{st.label}</span>
              <span className={`font-mono-num font-bold ${st.cls}`}>{st.val}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
