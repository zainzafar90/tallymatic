import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { cn } from '../../components/ui/cn';
import type { DashboardOverviewResponse, ExpenseBreakdownItem } from './dashboard.api';
import { DashboardMaskedMoney } from './dashboard-masked-money';

export interface DashboardProfitLossCardProps {
  kpis: DashboardOverviewResponse['kpis'];
  expenseBreakdown?: ExpenseBreakdownItem[];
  unitSummary: DashboardOverviewResponse['unitSummary'];
  showDivisions: boolean;
  currencyPrefix: string;
  onOpenReport: () => void;
}

export function DashboardProfitLossCard({
  kpis,
  expenseBreakdown = [],
  unitSummary,
  showDivisions,
  currencyPrefix,
  onOpenReport,
}: DashboardProfitLossCardProps) {
  const { t } = useTranslation('dashboard');
  const rev = Math.max(0, kpis.revenue);
  const netProfit = kpis.netProfit ?? 0;
  const exp = Math.max(0, kpis.expenses ?? 0);
  const profitPositive = Math.max(0, netProfit);
  const netMarginPct = rev > 0 ? Math.round((netProfit / rev) * 1000) / 10 : 0;
  const expShare = rev > 0 ? Math.min(100, (exp / rev) * 100) : 0;
  const profitShare = rev > 0 && netProfit > 0 ? Math.max(0, 100 - expShare) : 0;
  const maxDriver = expenseBreakdown[0]?.amount ?? 0;

  return (
    <div className="@container flex flex-col justify-between rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-white">{t('profitLoss.title')}</h3>
            {rev > 0 && kpis.netProfit !== null && (
              <span
                className={cn(
                  'font-mono-num shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                  netProfit >= 0
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                )}
              >
                {t('profitLoss.netMargin', { pct: netMarginPct })}
              </span>
            )}
          </div>
          <Button size="xs" variant="outline" onClick={onOpenReport}>
            {t('profitLoss.reports')} <ArrowRight className="size-3 rtl:rotate-180" />
          </Button>
        </div>

        {rev > 0 && (exp > 0 || profitPositive > 0) && (
          <div className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-zinc-100 p-0.5 dark:bg-white/5">
            {expShare > 0 && (
              <div style={{ width: `${expShare}%` }} className="h-full rounded-full bg-rose-500/85 dark:bg-rose-400/85" />
            )}
            {profitShare > 0 && (
              <div style={{ width: `${profitShare}%` }} className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500" />
            )}
          </div>
        )}

        <div className="mt-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-500 dark:text-zinc-400">{t('profitLoss.salesRevenue')}</span>
            <span className="font-mono-num font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatDisplayCurrency(kpis.revenue, currencyPrefix)}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-500 dark:text-zinc-400">{t('profitLoss.costAndExpenses')}</span>
            <span className="font-mono-num font-semibold tabular-nums text-rose-600 dark:text-rose-400">
              <DashboardMaskedMoney value={kpis.expenses} currencyPrefix={currencyPrefix} />
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-zinc-950/10 pt-3 text-sm dark:border-white/10">
            <span className="font-semibold text-zinc-900 dark:text-white">{t('profitLoss.netProfit')}</span>
            <span className={cn('font-mono-num font-bold tabular-nums', netProfit >= 0 ? 'text-zinc-950 dark:text-white' : 'text-rose-600 dark:text-rose-400')}>
              <DashboardMaskedMoney value={kpis.netProfit} currencyPrefix={currencyPrefix} />
            </span>
          </div>
        </div>
      </div>

      {expenseBreakdown.length > 1 && maxDriver > 0 && (
        <div className="mt-4 border-t border-zinc-950/10 pt-3.5 dark:border-white/10">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t('profitLoss.costDrivers')}</p>
          <div className="mt-2 space-y-1.5">
            {expenseBreakdown.slice(0, 4).map((item) => {
              const barPct = Math.max(4, Math.round((item.amount / maxDriver) * 100));

              return (
                <div key={item.accountCode} className="space-y-0.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-zinc-600 dark:text-zinc-300">{item.accountName}</span>
                    <span className="font-mono-num shrink-0 font-medium tabular-nums text-zinc-800 dark:text-zinc-200">
                      {formatDisplayCurrency(item.amount, currencyPrefix)}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-white/5">
                    <div
                      className={cn('h-full rounded-full', item.isCogs ? 'bg-amber-500 dark:bg-amber-400' : 'bg-rose-500 dark:bg-rose-400')}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showDivisions && unitSummary.length > 0 && (
        <div className="mt-4 border-t border-zinc-950/10 pt-3.5 dark:border-white/10">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t('profitLoss.divisionCashbox')}</p>
          <div className="mt-2 space-y-1.5 text-xs">
            {unitSummary.map((u) => (
              <div key={u.id} className="flex items-center justify-between">
                <span className="truncate text-zinc-600 dark:text-zinc-300">{u.name}</span>
                <span dir="ltr" className="font-mono-num shrink-0 tabular-nums text-emerald-600 dark:text-emerald-400">
                  +{formatCurrency(u.collected, '')} <span className="text-zinc-400">/ {formatCurrency(u.receivable, '')}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
