import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { DateText, useDateFormat } from '../../components/ui/date-text';
import { StatusBadge } from '../../components/ui/status-badge';
import type { BusinessUnitSummary, InvoiceView } from './khata.types';

export interface InvoiceSliceCardProps {
  invoice: InvoiceView;
  businessUnits: BusinessUnitSummary[];
}

export function InvoiceSliceCard({ invoice, businessUnits }: InvoiceSliceCardProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();
  const dateFormat = useDateFormat();
  const [expanded, setExpanded] = useState(invoice.balanceDue > 0);

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-start transition-colors hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]"
      >
        <div className="flex flex-wrap items-center gap-2">
          {expanded ? (
            <ChevronDown className="size-4 text-zinc-400" />
          ) : (
            <ChevronRight className="size-4 text-zinc-400 rtl:rotate-180" />
          )}
          <span className="font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
            {invoice.invoiceNumber}
          </span>
          <DateText value={invoice.invoiceDate} className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400" />
          <StatusBadge status={invoice.status} />
        </div>
        <div className="font-mono-num text-xs">
          <span className="text-zinc-500 dark:text-zinc-400">
            {formatDisplayCurrency(invoice.total, currencyPrefix)}
          </span>
          {invoice.balanceDue > 0 && (
            <>
              {' · '}
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {t('invoice.due', { amount: formatDisplayCurrency(invoice.balanceDue, currencyPrefix) })}
              </span>
            </>
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-zinc-950/5 px-4 pb-3.5 pt-3 dark:border-white/5">
          {invoice.unitSlices.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {invoice.unitSlices.map((slice) => {
                const pctSettled =
                  slice.original > 0
                    ? Math.min(100, Math.round(((slice.paid + slice.credited) / slice.original) * 100))
                    : 100;
                const unitMeta = businessUnits.find((unit) => unit.id === slice.businessUnitId);

                return (
                  <div
                    key={slice.businessUnitId}
                    className="rounded-lg bg-zinc-50 px-2.5 py-2 dark:bg-white/[4%]"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">
                        {slice.businessUnitName}
                      </span>
                      <span className="font-mono-num text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t('invoice.left', { amount: slice.remaining.toLocaleString() })}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pctSettled}%`,
                          backgroundColor: unitMeta?.colorHex ?? '#10b981',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-2.5 divide-y divide-zinc-950/5 text-xs dark:divide-white/5">
            {invoice.lines.map((line) => (
              <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <div className="min-w-0">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{line.productName}{line.serialNumber && ' · ' + line.serialNumber}</span>{' '}
                  <span className="text-zinc-500 dark:text-zinc-400">
                    × {line.qty} ({line.businessUnitName})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {line.claimExpiresAt && (
                    <Badge color="emerald">{t('invoice.claimUntil', { date: formatDisplayDate(line.claimExpiresAt, dateFormat) })}</Badge>
                  )}
                  <span className="font-mono-num font-medium text-zinc-900 dark:text-zinc-100">
                    {formatDisplayCurrency(line.lineTotal, currencyPrefix)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
