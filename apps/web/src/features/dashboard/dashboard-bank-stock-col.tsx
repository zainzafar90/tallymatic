import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import type { NavigateFn, StockFilterValue } from '../../app/nav-items';
import { cn } from '../../components/ui/cn';
import type { StockHealthSummary } from './dashboard.api';
import { DashboardMaskedMoney } from './dashboard-masked-money';

export interface DashboardBankStockColProps {
  bankBalances: Array<{ code: string; name: string; balance: number }>;
  stockHealth: StockHealthSummary;
  showBank: boolean;
  showStock: boolean;
  stockValuation: number | null;
  currencyPrefix: string;
  onNavigate: NavigateFn;
}

const BANK_COLORS = [
  'bg-emerald-600 dark:bg-emerald-500',
  'bg-teal-500 dark:bg-teal-400',
  'bg-sky-500 dark:bg-sky-400',
  'bg-amber-500 dark:bg-amber-400',
  'bg-zinc-500 dark:bg-zinc-400',
];

export function DashboardBankStockCol({
  bankBalances,
  stockHealth,
  showBank,
  showStock,
  stockValuation,
  currencyPrefix,
  onNavigate,
}: DashboardBankStockColProps) {
  const { t } = useTranslation('dashboard');
  const totalBankBalance = bankBalances.reduce((acc, b) => acc + Math.max(0, b.balance), 0);
  const totalSkus = Math.max(stockHealth.totalSkus, stockHealth.inStock + stockHealth.lowStock + stockHealth.outOfStock + stockHealth.oversold);

  const buckets: Array<{ labelKey: ParseKeys<'dashboard'>; filter: StockFilterValue; val: number; textCls: string; barCls: string }> = [
    { labelKey: 'stock.inStock', filter: 'in_stock', val: stockHealth.inStock, textCls: 'text-emerald-700 dark:text-emerald-400', barCls: 'bg-emerald-600 dark:bg-emerald-500' },
    { labelKey: 'stock.lowStock', filter: 'low_stock', val: stockHealth.lowStock, textCls: 'text-amber-700 dark:text-amber-400', barCls: 'bg-amber-500 dark:bg-amber-400' },
    { labelKey: 'stock.outOfStock', filter: 'out_of_stock', val: stockHealth.outOfStock, textCls: 'text-rose-600 dark:text-rose-400', barCls: 'bg-rose-500 dark:bg-rose-400' },
    { labelKey: 'stock.oversold', filter: 'oversold', val: stockHealth.oversold, textCls: 'text-sky-700 dark:text-sky-400', barCls: 'bg-sky-500 dark:bg-sky-400' },
  ];

  return (
    <div className="flex flex-col gap-5">
      {showBank && (
        <div className="@container rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{t('bank.title')}</h3>
              <p className="font-mono-num mt-0.5 text-lg font-bold tabular-nums text-zinc-950 dark:text-white">
                {formatDisplayCurrency(bankBalances.reduce((acc, b) => acc + b.balance, 0), currencyPrefix)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('banking')}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
            >
              {t('bank.banking')} <ArrowRight className="size-3 rtl:rotate-180" />
            </button>
          </div>

          {totalBankBalance > 0 && (
            <div className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-zinc-100 p-0.5 dark:bg-white/5">
              {bankBalances.map((b, idx) => {
                if (b.balance <= 0) {
                  return null;
                }

                const pct = Math.max(1.5, (b.balance / totalBankBalance) * 100);

                return (
                  <div
                    key={b.code}
                    style={{ width: `${pct}%` }}
                    className={cn('h-full rounded-full', BANK_COLORS[idx % BANK_COLORS.length])}
                  />
                );
              })}
            </div>
          )}

          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {bankBalances.map((b, idx) => (
              <button
                key={b.code}
                type="button"
                onClick={() => onNavigate('banking')}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1.5 text-xs hover:bg-zinc-50 dark:hover:bg-white/5"
              >
                <span className="inline-flex min-w-0 items-center gap-2 text-zinc-700 dark:text-zinc-300">
                  <span className={cn('size-2 shrink-0 rounded-full', BANK_COLORS[idx % BANK_COLORS.length])} />
                  <span className="truncate">{b.name}</span>
                </span>
                <span className={cn('font-mono-num shrink-0 font-semibold tabular-nums', b.balance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-950 dark:text-white')}>
                  {formatDisplayCurrency(b.balance, currencyPrefix)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {showStock && (
        <div className="@container rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{t('stock.title')}</h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('stock.skusCount', { count: totalSkus })}</p>
            </div>
            <span className="font-mono-num shrink-0 text-xs font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
              {t('stock.value')} <DashboardMaskedMoney value={stockValuation} currencyPrefix={currencyPrefix} />
            </span>
          </div>

          {totalSkus > 0 && (
            <div className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-zinc-100 p-0.5 dark:bg-white/5">
              {buckets.map((st) => {
                if (st.val <= 0) {
                  return null;
                }

                const pct = Math.max(1.5, (st.val / totalSkus) * 100);

                return <div key={st.labelKey} style={{ width: `${pct}%` }} className={cn('h-full rounded-full', st.barCls)} />;
              })}
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
            {buckets.map((st) => (
              <button
                key={st.labelKey}
                type="button"
                onClick={() => onNavigate('inventory-products', { stockFilter: st.filter })}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-zinc-50 px-3 py-2 hover:bg-zinc-100 dark:bg-white/[3%] dark:hover:bg-white/[6%]"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span className={cn('size-1.5 shrink-0 rounded-full', st.barCls)} />
                  <span className="truncate text-zinc-600 dark:text-zinc-400">{t(st.labelKey)}</span>
                </span>
                <span className={cn('font-mono-num shrink-0 font-bold tabular-nums', st.textCls)}>{st.val}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
