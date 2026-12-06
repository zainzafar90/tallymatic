import { ArrowRight } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import type { StockHealthSummary } from './dashboard.api';

export interface DashboardStockHealthProps {
  stockHealth: StockHealthSummary;
  stockValuation: number;
  currencyPrefix: string;
  onOpenStock: () => void;
}

export function DashboardStockHealth({
  stockHealth,
  stockValuation,
  currencyPrefix,
  onOpenStock,
}: DashboardStockHealthProps) {
  const denom = Math.max(1, stockHealth.totalSkus);
  const segs = [
    { label: 'In Stock', count: stockHealth.inStock, color: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
    { label: 'Low Stock', count: stockHealth.lowStock, color: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
    { label: 'Out of Stock', count: stockHealth.outOfStock, color: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-400' },
    { label: 'Oversold', count: stockHealth.oversold, color: 'bg-indigo-500', text: 'text-indigo-700 dark:text-indigo-400' },
  ];

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Inventory Health</h3>
          <span className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
            FIFO Value: <strong className="text-zinc-900 dark:text-white">{formatCurrency(stockValuation, currencyPrefix)}</strong> ({stockHealth.totalSkus} SKUs)
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenStock}
          className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400"
        >
          <span>Products & Price Lists</span>
          <ArrowRight className="size-3" />
        </button>
      </div>

      <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
        {segs.map((s) =>
          s.count > 0 ? (
            <div
              key={s.label}
              title={`${s.label}: ${s.count}`}
              className={`h-full ${s.color}`}
              style={{ width: `${(s.count / denom) * 100}%` }}
            />
          ) : null
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {segs.map((s) => (
          <div key={s.label} className="inline-flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${s.color}`} />
            <span className="text-zinc-600 dark:text-zinc-400">{s.label}:</span>
            <span className={`font-mono-num font-semibold ${s.text}`}>{s.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
