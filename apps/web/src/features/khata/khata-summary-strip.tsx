import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Divider } from '../../components/ui/divider';
import type { KhataOverviewResponse } from './khata.types';

export interface KhataSummaryStripProps {
  summary: KhataOverviewResponse['summary'];
}

export function KhataSummaryStrip({ summary }: KhataSummaryStripProps) {
  const { t } = useLocale();
  const lotLabel = summary.atRiskLots === 1 ? 'lot' : 'lots';

  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
      <div className="flex flex-col gap-1">
        <Divider />
        <p className="mt-3 flex h-7 items-center truncate text-sm font-medium text-zinc-500 dark:text-zinc-400">
          {t.youWillGet}
        </p>
        <p className="font-mono-num flex h-9 items-center text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
          {formatCurrency(summary.youWillGet, t.currencyPrefix)}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <Divider />
        <p className="mt-3 flex h-7 items-center truncate text-sm font-medium text-zinc-500 dark:text-zinc-400">
          {t.cashCollected}
        </p>
        <p className="font-mono-num flex h-9 items-center text-2xl font-semibold text-zinc-950 dark:text-white">
          {formatCurrency(summary.cashCollected, t.currencyPrefix)}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <Divider />
        <p className="mt-3 flex h-7 items-center truncate text-sm font-medium text-zinc-500 dark:text-zinc-400">
          {t.atRiskLots}
        </p>
        <div className="flex h-9 items-center gap-2">
          <p className="font-mono-num text-2xl font-semibold text-zinc-950 dark:text-white">
            {summary.atRiskLots} {lotLabel}
          </p>
          {summary.atRiskLots > 0 && <Badge color="rose">Action</Badge>}
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Divider />
        <p className="mt-3 flex h-7 items-center truncate text-sm font-medium text-zinc-500 dark:text-zinc-400">
          {t.openRmas}
        </p>
        <div className="flex h-9 items-center gap-2">
          <p className="font-mono-num text-2xl font-semibold text-zinc-950 dark:text-white">
            {summary.activeClaims}
          </p>
          {summary.activeClaims > 0 && <Badge color="amber">Open Claims</Badge>}
        </div>
      </div>
    </div>
  );
}
