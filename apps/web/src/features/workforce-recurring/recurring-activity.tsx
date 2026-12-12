import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { queryKeys } from '../../app/query-keys';
import { useUrlParam } from '../../app/url-state';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { useSessionQuery } from '../auth/auth.queries';
import { PATTERN_KEYS, TPL_TYPE_KEYS } from './recurring-templates-table';
import { workforceRecurringApi, type RecurringExecution, type RecurringOverviewDto } from './workforce-recurring.api';

type Due = RecurringOverviewDto['missedQueue'][number];
type Row = Due | RecurringExecution;

interface Props {
  data: RecurringOverviewDto;
  history: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onRun?: (id: string) => void;
}

const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' });

export function RecurringActivity({ data, history, refreshing, onRefresh, onRun }: Props) {
  const { t } = useTranslation(['workforce', 'common']);
  const { data: session } = useSessionQuery();
  const prefix = history ? 'history' : 'due';
  const list = useUrlPagedList(prefix, 20);
  const [filter, setFilter] = useUrlParam(`${prefix}Status`, '');
  const choices = history
    ? [{ value: 'posted', label: t('activity.posted') }, { value: 'draft_created', label: t('activity.draftCreated') }]
    : [{ value: 'overdue', label: t('activity.overdue') }, { value: 'today', label: t('activity.today') }];
  const status = choices.find(c => c.value === filter)?.value ?? '';
  const { limit, offset, q } = list.params;
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });

  if (q) {
    query.set('q', q);
  }

  if (status) {
    query.set('status', status);
  }

  const runs = useQuery({
    queryKey: [...queryKeys.recurringOverview, 'history', session?.organization?.id, session?.user.id, query.toString()],
    queryFn: ({ signal }) => workforceRecurringApi.getHistory(query.toString(), signal),
    enabled: history, retry: false,
  });
  const term = list.search.trim().toLowerCase();
  const matches = history ? [] : data.missedQueue.filter(item =>
    (!status || (item.scheduledDate < data.today ? 'overdue' : 'today') === status)
    && (item.templateName.toLowerCase().includes(term) || item.scheduledDate.includes(term)));
  const total = history ? runs.data?.total ?? 0 : matches.length;
  const rows: Row[] = history ? runs.data?.rows ?? [] : matches.slice(offset, offset + limit);
  const hint = history ? t('activity.findHistory') : t('activity.findDue');
  const canRefresh = history ? !runs.isFetching : !refreshing;

  function label(row: Row) {
    if ('next' in row) {
      return row.scheduledDate < data.today ? t('activity.overdue') : t('activity.today');
    }

    if (row.status === 'draft_created') {
      return t('activity.draftCreated');
    }

    return row.status === 'posted' ? t('activity.posted') : row.status;
  }

  function controls() {
    if (history && runs.isError) {
      return <QueryErrorState title={t('activity.failed')} error={runs.error} onRetry={() => void runs.refetch()} />;
    }

    if (history && runs.isPending) {
      return <p role="status" className="p-4 text-sm">{t('activity.loading')}</p>;
    }

    if (rows.length === 0) {
      return (
        <div className="space-y-2 py-8 text-center text-sm text-zinc-600 dark:text-zinc-300">
          <p>{t('activity.empty')}</p>
          {list.page > 0 && <Button size="sm" onClick={() => list.setPage(0)}>{t('activity.first')}</Button>}
        </div>
      );
    }

    return (
      <>
        <ul className="divide-y divide-zinc-950/10 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-zinc-900">
          {rows.map(row => {
            const tpl = TPL_TYPE_KEYS[row.templateType];
            const pattern = PATTERN_KEYS[row.pattern];
            const id = 'id' in row ? row.id : row.templateId + row.scheduledDate;
            const pending = 'next' in row;

            return (
              <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3 text-sm md:grid-cols-[minmax(0,1fr)_9rem_12rem_9rem] md:gap-4 md:p-4">
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-semibold text-zinc-950 dark:text-white">{row.templateName}</p>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300">{tpl ? t(tpl) : row.templateType} · {pattern ? t(pattern) : row.pattern}</p>
                  <details className="mt-1 text-xs text-zinc-600 dark:text-zinc-300">
                    <summary className="cursor-pointer">{t('activity.ids')}</summary>
                    <p>{t('activity.organization')} {session?.organization?.id}</p>
                    <p>{t('activity.scheduleId')} {row.templateId}</p>
                    {!pending && <p>{t('activity.runId')} {row.id}</p>}
                  </details>
                </div>
                <div className="text-end md:text-start">
                  <p className="font-mono-num">{row.scheduledDate}</p>
                  <Badge color={pending ? 'amber' : 'sky'}>{label(row)}</Badge>
                </div>
                <div className="min-w-0 wrap-anywhere text-xs text-zinc-600 dark:text-zinc-300">
                  {pending && (row.processAsDraft ? t('activity.draft') : t('activity.post'))}
                  {!pending && row.executedAt && <time dateTime={row.executedAt}>{stamp.format(new Date(row.executedAt))} PKT</time>}
                </div>
                <div className="text-end">
                  {pending && row.next && onRun && (
                    <Button size="xs" disabled={refreshing} onClick={() => onRun(row.templateId)}>{t('activity.review')}</Button>
                  )}
                  {!pending && <span className="inline-block max-w-32 font-mono-num text-xs wrap-anywhere">{row.generatedVoucherNo ?? '—'}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <PaginationBar total={total} pageSize={limit} page={list.page} onPageChange={list.setPage} />
      </>
    );
  }

  return (
    <section className="space-y-3">
      <p className="text-xs text-zinc-600 dark:text-zinc-300">
        {history ? t('activity.historyNote') : t('activity.dueNote', { date: data.today })}
      </p>
      {!history && data.moreDue && (
        <p className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">{t('activity.capped', { limit: data.queueLimit })}</p>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
        <Input type="search" className="col-span-2 sm:col-span-1" value={list.search} maxLength={160} aria-label={hint}
          placeholder={hint} onChange={e => list.setSearch(e.target.value)} />
        <Select ariaLabel={t('common:fields.status')} value={status} options={[{ value: '', label: t('activity.all') }, ...choices]}
          onChange={value => {
            setFilter(value);
            list.setPage(0);
          }} />
        <Button disabled={!canRefresh} onClick={() => history ? void runs.refetch() : onRefresh()}>
          <RefreshCw className="size-4" /> {t('activity.refresh')}
        </Button>
      </div>
      {controls()}
    </section>
  );
}
