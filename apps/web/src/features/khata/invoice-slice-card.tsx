import { Receipt } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import type { BusinessUnitSummary, InvoiceView } from './khata.types';

export interface InvoiceSliceCardProps {
  invoice: InvoiceView;
  businessUnits: BusinessUnitSummary[];
}

export function InvoiceSliceCard({ invoice, businessUnits }: InvoiceSliceCardProps) {
  const { t } = useLocale();
  const isPaid = invoice.status === 'paid';

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Receipt className="size-4 text-zinc-400" />
          <span className="font-mono-num text-sm font-semibold text-zinc-950 dark:text-white">
            {invoice.invoiceNumber}
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">{invoice.invoiceDate}</span>
          <Badge color={isPaid ? 'emerald' : 'amber'}>{invoice.status.replace('_', ' ')}</Badge>
        </div>
        <div className="font-mono-num text-sm">
          <span className="text-zinc-500 dark:text-zinc-400">
            Total {formatCurrency(invoice.total, t.currencyPrefix)}
          </span>{' '}
          ·{' '}
          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
            Open {formatCurrency(invoice.balanceDue, t.currencyPrefix)}
          </span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {invoice.unitSlices.map((slice) => {
          const pctSettled =
            slice.original > 0
              ? Math.min(100, Math.round(((slice.paid + slice.credited) / slice.original) * 100))
              : 100;
          const unitMeta = businessUnits.find((unit) => unit.id === slice.businessUnitId);

          return (
            <div
              key={slice.businessUnitId}
              className="rounded-lg border border-zinc-950/5 bg-zinc-50 p-2.5 dark:border-white/5 dark:bg-white/[4%]"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-950 dark:text-white">
                  {slice.businessUnitName}
                </span>
                <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                  {pctSettled}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
                <div
                  className="h-full rounded-full transition-[width] duration-300 ease-out"
                  style={{
                    width: `${pctSettled}%`,
                    backgroundColor: unitMeta?.colorHex ?? '#10b981',
                  }}
                />
              </div>
              <div className="font-mono-num mt-1.5 flex justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Paid {slice.paid.toLocaleString()}</span>
                <span>Left {slice.remaining.toLocaleString()}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 divide-y divide-zinc-950/5 border-t border-zinc-950/5 pt-2 text-xs dark:divide-white/5 dark:border-white/5">
        {invoice.lines.map((line) => (
          <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <span className="font-medium text-zinc-950 dark:text-white">{line.productName}</span>{' '}
              <span className="text-zinc-500 dark:text-zinc-400">
                × {line.qty} ({line.businessUnitName} · Lot {line.lotCode ?? '—'})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Badge color={line.claimExpiresAt ? 'emerald' : 'zinc'}>
                {line.claimExpiresAt ? `Claim until ${line.claimExpiresAt}` : 'No Warranty'}
              </Badge>
              <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
                {formatCurrency(line.lineTotal, t.currencyPrefix)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
