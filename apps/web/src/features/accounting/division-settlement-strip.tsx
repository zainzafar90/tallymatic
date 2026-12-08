import { Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import type { BusinessUnitSummary } from '../khata/khata.types';

export interface DivisionSettlementStripProps {
  businessUnits: BusinessUnitSummary[];
}

export function DivisionSettlementStrip({ businessUnits }: DivisionSettlementStripProps) {
  const { t } = useTranslation('accounting');
  const { currencyPrefix } = useLocale();

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <Layers className="size-4 text-zinc-400" />
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('settlement.title')}
        </h3>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {businessUnits.map((unit) => (
          <div
            key={unit.id}
            className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: unit.colorHex }} />
                <span className="font-semibold text-zinc-950 dark:text-white">{unit.name}</span>
              </div>
              <Badge color="zinc" className="font-mono-num">
                {t('settlement.priority', { rank: unit.priorityRank })}
              </Badge>
            </div>
            <div className="mt-3.5 grid grid-cols-2 gap-y-2.5 text-xs">
              <div>
                <p className="text-zinc-500 dark:text-zinc-400">{t('settlement.cashCollected')}</p>
                <p className="font-mono-num mt-0.5 font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatDisplayCurrency(unit.cashCollected, currencyPrefix)}
                </p>
              </div>
              <div>
                <p className="text-zinc-500 dark:text-zinc-400">{t('settlement.openReceivables')}</p>
                <p className="font-mono-num mt-0.5 font-semibold text-zinc-950 dark:text-white">
                  {formatDisplayCurrency(unit.openReceivable, currencyPrefix)}
                </p>
              </div>
              <div>
                <p className="text-zinc-500 dark:text-zinc-400">{t('settlement.grossProfit')}</p>
                <p className="font-mono-num mt-0.5 font-semibold text-zinc-950 dark:text-white">
                  {formatDisplayCurrency(unit.grossProfit, currencyPrefix)}
                </p>
              </div>
              <div>
                <p className="text-zinc-500 dark:text-zinc-400">{t('settlement.sharedTillOwes')}</p>
                <p className="font-mono-num mt-0.5 font-semibold text-amber-600 dark:text-amber-400">
                  {formatDisplayCurrency(unit.interUnitDue, currencyPrefix)}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
