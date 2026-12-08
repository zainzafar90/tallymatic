import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Input } from '../../components/ui/input';
import type { TrancheMode } from './khata.types';
import type { TranchePreviewRow } from './tranche-preview';

export interface TrancheSplitPreviewProps {
  rows: TranchePreviewRow[];
  mode: TrancheMode;
  isManualEntry: boolean;
  manualSplits: Record<string, string>;
  onManualChange: (unitId: string, rawValue: string) => void;
}

export function TrancheSplitPreview({
  rows,
  mode,
  isManualEntry,
  manualSplits,
  onManualChange,
}: TrancheSplitPreviewProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-zinc-50 p-3.5 dark:border-white/10 dark:bg-white/[4%]">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        {t('tranche.preview', { mode: t(`allocation.${mode}`) })}
      </p>
      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {rows.map((row) => (
          <div
            key={row.unitId}
            className="rounded-lg border border-zinc-950/10 bg-white p-2.5 dark:border-white/10 dark:bg-zinc-900"
          >
            <p className="text-xs font-semibold text-zinc-950 dark:text-white">{row.unitName}</p>
            {isManualEntry ? (
              <Input
                type="number"
                isMono
                value={manualSplits[row.unitId] ?? '0'}
                onChange={(e) => onManualChange(row.unitId, e.target.value)}
                className="mt-1 px-2 py-1"
              />
            ) : (
              <p className="font-mono-num mt-0.5 text-base font-semibold text-emerald-600 dark:text-emerald-400">
                <span dir="ltr">+{formatDisplayCurrency(row.allocated, currencyPrefix)}</span>
              </p>
            )}
            <p className="font-mono-num mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {t('tranche.left', { amount: formatDisplayCurrency(row.remainingAfter, currencyPrefix) })}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
