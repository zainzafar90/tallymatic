import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import type { DashboardOverviewResponse } from './dashboard.api';

export interface DashboardProfitLossCardProps {
  kpis: DashboardOverviewResponse['kpis'];
  unitSummary: DashboardOverviewResponse['unitSummary'];
  showDivisions: boolean;
  currencyPrefix: string;
  onOpenReport: () => void;
}

export function DashboardProfitLossCard({
  kpis,
  unitSummary,
  showDivisions,
  currencyPrefix,
  onOpenReport,
}: DashboardProfitLossCardProps) {
  const { t } = useTranslation('dashboard');

  return (
    <div className="flex flex-col justify-between rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('profitLoss.title')}</h3>
          <Button size="xs" variant="outline" onClick={onOpenReport}>
            {t('profitLoss.reports')} <ArrowRight className="size-3 rtl:rotate-180" />
          </Button>
        </div>
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-500">{t('profitLoss.salesRevenue')}</span>
            <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
              {formatDisplayCurrency(kpis.revenue, currencyPrefix)}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-500">{t('profitLoss.costAndExpenses')}</span>
            <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
              {formatDisplayCurrency(kpis.expenses, currencyPrefix)}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-zinc-950/10 pt-3 text-sm dark:border-white/10">
            <span className="font-semibold text-zinc-900 dark:text-white">{t('profitLoss.netProfit')}</span>
            <span className="font-mono-num font-bold text-zinc-950 dark:text-white">
              {formatDisplayCurrency(kpis.netProfit, currencyPrefix)}
            </span>
          </div>
        </div>
      </div>

      {showDivisions && unitSummary.length > 0 && (
        <div className="mt-5 border-t border-zinc-950/10 pt-4 dark:border-white/10">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{t('profitLoss.divisionCashbox')}</p>
          <div className="mt-2 space-y-1.5 text-xs">
            {unitSummary.map((u) => (
              <div key={u.id} className="flex items-center justify-between">
                <span className="text-zinc-600 dark:text-zinc-300">{u.name}</span>
                <span dir="ltr" className="font-mono-num text-emerald-600 dark:text-emerald-400">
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
