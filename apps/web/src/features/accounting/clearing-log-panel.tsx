import { formatDisplayCurrency } from '../../app/format-currency';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import { DateText } from '../../components/ui/date-text';
import { clearingReasonLabel } from './accounting-labels';
import type { ClearingLogItem } from './accounting.types';

export interface ClearingLogPanelProps {
  clearings: ClearingLogItem[];
}

export function ClearingLogPanel({ clearings }: ClearingLogPanelProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const { currencyPrefix } = useLocale();

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        {t('clearing.title', { count: clearings.length })}
      </h3>
      <div className="mt-2.5 max-h-56 divide-y divide-zinc-950/5 overflow-y-auto text-xs dark:divide-white/5">
        {clearings.map((entry) => (
          <div key={entry.id} className="flex items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <p className="truncate font-semibold text-zinc-950 dark:text-white">
                {entry.fromLabel} → {entry.toUnitName}
              </p>
              <p className="truncate text-zinc-500 dark:text-zinc-400">
                <DateText value={entry.date} /> · {entry.reference} · {clearingReasonLabel(t, entry.reason)}
              </p>
            </div>
            <span dir="ltr" className="shrink-0 font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
              {formatDisplayCurrency(entry.amount, currencyPrefix)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
