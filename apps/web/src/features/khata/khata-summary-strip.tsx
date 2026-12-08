import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { KhataOverviewResponse } from './khata.types';

export interface KhataSummaryStripProps {
  summary: KhataOverviewResponse['summary'];
}

export function KhataSummaryStrip({ summary }: KhataSummaryStripProps) {
  const { t } = useLocale();
  const lotLabel = summary.atRiskLots === 1 ? 'lot' : 'lots';

  return (
    <div className="grid grid-cols-2 divide-y divide-zinc-950/5 rounded-xl border border-zinc-950/10 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="px-4 py-3">
        <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t.youWillGet}</p>
        <p className="font-mono-num mt-0.5 text-lg font-semibold text-emerald-600 dark:text-emerald-400">
          {formatCurrency(summary.youWillGet, t.currencyPrefix)}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t.cashCollected}</p>
        <p className="font-mono-num mt-0.5 text-lg font-semibold text-zinc-950 dark:text-white">
          {formatCurrency(summary.cashCollected, t.currencyPrefix)}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t.atRiskLots}</p>
        <p className="font-mono-num mt-0.5 text-lg font-semibold text-zinc-950 dark:text-white">
          {summary.atRiskLots} {lotLabel}
        </p>
      </div>
      <div className="px-4 py-3">
        <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t.openRmas}</p>
        <p className="font-mono-num mt-0.5 text-lg font-semibold text-zinc-950 dark:text-white">
          {summary.activeClaims}
        </p>
      </div>
    </div>
  );
}
