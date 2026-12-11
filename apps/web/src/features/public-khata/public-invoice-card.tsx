import type { ParseKeys } from 'i18next';
import { Receipt } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { Badge } from '../../components/ui/badge';
import type { InvoiceView } from '../khata/khata.types';

const STATUS_KEYS: Record<string, ParseKeys<'ledger'>> = {
  paid: 'public.status.paid',
  partially_paid: 'public.status.partially_paid',
  approved: 'public.status.approved',
  draft: 'public.status.draft',
  voided: 'public.status.voided',
};

export interface PublicInvoiceCardProps {
  invoice: InvoiceView;
  currencyPrefix: string;
}

export function PublicInvoiceCard({ invoice, currencyPrefix }: PublicInvoiceCardProps) {
  const { t } = useTranslation('ledger');

  return (
    <div className="rounded-xl border border-zinc-950/10 p-4 dark:border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Receipt className="size-4 text-zinc-400" />
          <span dir="ltr" className="font-mono-num text-sm font-semibold text-zinc-950 dark:text-white">
            {invoice.invoiceNumber}
          </span>
          <span dir="ltr" className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
            {formatDisplayDate(invoice.invoiceDate)}
          </span>
          <Badge color={invoice.status === 'paid' ? 'emerald' : 'amber'}>
            {t(STATUS_KEYS[invoice.status] ?? 'public.status.unknown')}
          </Badge>
        </div>
        <span className="font-mono-num text-sm font-semibold text-emerald-600 dark:text-emerald-400">
          {t('public.open', { amount: formatDisplayCurrency(invoice.balanceDue, currencyPrefix) })}
        </span>
      </div>

      <div className="mt-3 divide-y divide-zinc-950/5 border-t border-zinc-950/5 pt-2 text-xs dark:divide-white/5 dark:border-white/5">
        {invoice.lines.map((line) => (
          <div key={line.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span className="text-zinc-800 dark:text-zinc-200">
              {line.productName} × {line.qty}{' '}
              <span className="text-zinc-500 dark:text-zinc-400">({line.businessUnitName})</span>
            </span>
            <div className="flex items-center gap-2">
              {line.claimExpiresAt && (
                <Badge color="emerald">{t('invoice.claimUntil', { date: formatDisplayDate(line.claimExpiresAt) })}</Badge>
              )}
              <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
                {formatDisplayCurrency(line.lineTotal, currencyPrefix)}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
