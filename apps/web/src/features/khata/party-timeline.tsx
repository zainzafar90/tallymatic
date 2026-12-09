import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { usePartyTimeline } from './khata.queries';

export interface PartyTimelineProps {
  customerId: string;
}

export function PartyTimeline({ customerId }: PartyTimelineProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();
  const timeline = usePartyTimeline(customerId);
  const rows = timeline.data?.rows ?? [];

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        {t('timeline.title')} ({rows.length})
      </h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">{t('timeline.empty')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.map((row) => {
            const net = row.debit - row.credit;

            return (
            <li key={row.journalId} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-zinc-950 dark:text-white">{row.details}</p>
                <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                  {row.date} · {row.voucherNo}
                </p>
              </div>
              <div className="shrink-0 text-end">
                <p
                  className={
                    net > 0
                      ? 'font-mono-num text-sm font-semibold text-zinc-950 dark:text-white'
                      : 'font-mono-num text-sm font-semibold text-emerald-600 dark:text-emerald-400'
                  }
                >
                  {net > 0
                    ? `${t('timeline.billed')} ${formatDisplayCurrency(net, currencyPrefix)}`
                    : `${t('timeline.received')} ${formatDisplayCurrency(-net, currencyPrefix)}`}
                </p>
                <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                  {t('timeline.balance')} {formatDisplayCurrency(row.balance, currencyPrefix)}
                </p>
              </div>
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
