import { useTranslation } from 'react-i18next';
import { minorToDecimalString } from '@tezaccount/shared';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import type { InvoiceView } from './khata.types';
import { sumOpenMinor } from './receive-payment-plan';

export interface ReceivePaymentBillsProps {
  invoices: InvoiceView[];
  picks: Record<string, string>;
  onChange: (invoiceId: string, value: string) => void;
}

export function ReceivePaymentBills({ invoices, picks, onChange }: ReceivePaymentBillsProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();

  if (invoices.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">{t('receive.pickBills')}</p>
      <ul className="divide-y divide-zinc-950/5 rounded-lg border border-zinc-950/10 dark:divide-white/5 dark:border-white/10">
        {invoices.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
            <span className="font-mono-num font-semibold">{inv.invoiceNumber}</span>
            <DateText value={inv.invoiceDate} />
            <span className="font-mono-num ms-auto">{formatDisplayCurrency(inv.balanceDue, currencyPrefix)}</span>
            <input
              inputMode="decimal"
              aria-label={t('receive.applyTo', { number: inv.invoiceNumber })}
              value={picks[inv.id] ?? ''}
              placeholder="0.00"
              onChange={(e) => onChange(inv.id, e.target.value)}
              className="font-mono-num w-28 rounded-md border border-zinc-950/15 bg-white px-2 py-1 text-end dark:border-white/15 dark:bg-zinc-900"
            />
            <Button type="button" size="xs" variant="outline" onClick={() => onChange(inv.id, minorToDecimalString(sumOpenMinor([inv])))}>
              {t('receive.billFull')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
