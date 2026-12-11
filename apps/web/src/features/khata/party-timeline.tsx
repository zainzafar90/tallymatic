import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { isoYearMonth, monthDateRange } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { usePartyTimeline } from './khata.queries';

export interface PartyTimelineProps {
  customerId: string;
}

type TimelineFilter = { mode: 'latest' } | { mode: 'month'; ym: string } | { mode: 'all' };

const DEFAULT_TIMELINE_LIMIT = 50;

export function PartyTimeline({ customerId }: PartyTimelineProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const { currencyPrefix } = useLocale();
  const thisMonth = isoYearMonth(0);
  const lastMonth = isoYearMonth(-1);
  const [filter, setFilter] = useState<TimelineFilter>({ mode: 'latest' });

  let queryParams: { fromDate?: string; toDate?: string; limit?: number } | undefined;

  if (filter.mode === 'latest') {
    queryParams = { limit: DEFAULT_TIMELINE_LIMIT };
  } else if (filter.mode === 'month') {
    const range = monthDateRange(filter.ym);

    queryParams = { fromDate: range.from, toDate: range.to };
  }

  const timeline = usePartyTimeline(customerId, queryParams);
  const rows = timeline.data?.rows ?? [];
  const totalCount = timeline.data?.totalCount ?? rows.length;
  const hasMore = Boolean(timeline.data?.hasMore);
  const broughtForward = timeline.data?.broughtForward ?? 0;
  const isMonthFilter = filter.mode === 'month';
  const showBroughtForward = Boolean(timeline.data && (isMonthFilter || hasMore || broughtForward !== 0));
  const countLabel = hasMore
    ? t('timeline.showingOf', { shown: rows.length, total: totalCount })
    : String(rows.length);

  function handleMonthChange(ym: string) {
    if (!ym) {
      setFilter({ mode: 'latest' });

      return;
    }

    setFilter({ mode: 'month', ym });
  }

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('timeline.title')} ({countLabel})
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant={filter.mode === 'latest' ? 'dark' : 'outline'}
            onClick={() => setFilter({ mode: 'latest' })}
          >
            {t('timeline.latest50')}
          </Button>
          <Input
            type="month"
            aria-label={t('timeline.filterByMonth')}
            value={isMonthFilter ? filter.ym : ''}
            onChange={(e) => handleMonthChange(e.target.value)}
            className="w-36"
          />
          <Button
            size="xs"
            variant={isMonthFilter && filter.ym === thisMonth ? 'dark' : 'outline'}
            onClick={() => setFilter({ mode: 'month', ym: thisMonth })}
          >
            {t('timeline.thisMonth')}
          </Button>
          <Button
            size="xs"
            variant={isMonthFilter && filter.ym === lastMonth ? 'dark' : 'outline'}
            onClick={() => setFilter({ mode: 'month', ym: lastMonth })}
          >
            {t('timeline.lastMonth')}
          </Button>
          <Button
            size="xs"
            variant={filter.mode === 'all' ? 'dark' : 'outline'}
            onClick={() => setFilter({ mode: 'all' })}
          >
            {t('timeline.allTime')}
          </Button>
        </div>
      </div>

      {timeline.isError && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <span>{t('timeline.loadFailed')}</span>
          <Button size="xs" variant="outline" onClick={() => void timeline.refetch()}>
            {t('common:actions.retry')}
          </Button>
        </div>
      )}

      {!timeline.isError && rows.length === 0 && !showBroughtForward && (
        <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">
          {isMonthFilter ? t('timeline.emptyPeriod') : t('timeline.empty')}
        </p>
      )}

      {!timeline.isError && (rows.length > 0 || showBroughtForward) && (
        <ul className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.length === 0 && (
            <li className="py-2.5 text-sm text-zinc-500 dark:text-zinc-400">
              {t('timeline.emptyPeriod')}
            </li>
          )}
          {rows.map((row) => {
            const net = row.debit - row.credit;

            return (
              <li key={row.journalId} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-zinc-950 dark:text-white">{row.details}</p>
                  {row.notes && <p className="mt-0.5 truncate text-xs text-zinc-600 dark:text-zinc-300" title={row.notes}>{row.notes}</p>}
                  <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                    <DateText value={row.date} /> · {row.voucherNo}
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
          {showBroughtForward && (
            <li className="flex items-center justify-between gap-3 py-2.5 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-medium">{t('timeline.broughtForward')}</span>
              <span className="font-mono-num font-semibold text-zinc-700 dark:text-zinc-200">
                {formatDisplayCurrency(broughtForward, currencyPrefix)}
              </span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
