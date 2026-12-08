import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../../app/format-currency';
import { Badge } from '../../../components/ui/badge';
import { DateText } from '../../../components/ui/date-text';
import type { ReturnableLineDto } from './quick-return.api';

export interface ReturnableLineListProps {
  lines: ReturnableLineDto[];
  selectedLineId: string;
  currencyPrefix: string;
  isLoading: boolean;
  onSelect: (line: ReturnableLineDto) => void;
}

export function ReturnableLineList({
  lines,
  selectedLineId,
  currencyPrefix,
  isLoading,
  onSelect,
}: ReturnableLineListProps) {
  const { t } = useTranslation('sales');

  if (isLoading) {
    return <p className="py-6 text-center text-xs text-zinc-500">{t('quickReturn.loadingLines')}</p>;
  }

  if (lines.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-950/15 p-5 text-center text-xs text-zinc-500 dark:border-white/15 dark:text-zinc-400">
        {t('quickReturn.noMatchingLines')}
      </div>
    );
  }

  return (
    <div className="max-h-56 space-y-2 overflow-y-auto pe-1">
      {lines.map((line) => {
        const active = line.lineId === selectedLineId;
        const hasOpenBalance = line.invoiceBalanceDue > 0.005;

        return (
          <button
            key={line.lineId}
            type="button"
            onClick={() => onSelect(line)}
            className={`w-full cursor-pointer rounded-xl border p-3 text-start transition ${
              active
                ? 'border-emerald-600 bg-emerald-500/10 ring-1 ring-emerald-500/40 dark:border-emerald-500 dark:bg-emerald-500/15'
                : 'border-zinc-950/10 bg-white hover:border-zinc-950/25 hover:bg-zinc-50/70 dark:border-white/10 dark:bg-zinc-900/60 dark:hover:border-white/25 dark:hover:bg-white/[4%]'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {line.invoiceNumber}
                  </span>
                  {line.reference && (
                    <Badge color="zinc">{line.reference}</Badge>
                  )}
                  <span className="text-[11px] text-zinc-500">
                    <DateText value={line.invoiceDate} /> · {line.customerName}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  {line.productCode} · {line.productName}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {hasOpenBalance ? (
                  <Badge color="amber">
                    {t('quickReturn.openInv', { amount: isolateLtr(formatDisplayCurrency(line.invoiceBalanceDue, currencyPrefix)) })}
                  </Badge>
                ) : (
                  <Badge color="emerald">{t('quickReturn.alreadyPaid')}</Badge>
                )}
                {line.warrantyStatus === 'in_warranty' && line.warrantyDaysLeft !== null && (
                  <Badge color="emerald">{t('quickReturn.warrantyDaysLeft', { days: line.warrantyDaysLeft })}</Badge>
                )}
                {line.warrantyStatus === 'expired' && (
                  <Badge color="rose">{t('quickReturn.warrantyExpired')}</Badge>
                )}
                {active && (
                  <span className="inline-flex size-5 items-center justify-center rounded-full bg-emerald-600 text-white">
                    <Check className="size-3" />
                  </span>
                )}
              </div>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>{t('quickReturn.ratePerUnit', { rate: isolateLtr(formatDisplayCurrency(line.unitNetRate, currencyPrefix)) })}</span>
              <span>{t('quickReturn.returnableLeft', { qty: line.returnableQty, sold: line.qtySold })}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
