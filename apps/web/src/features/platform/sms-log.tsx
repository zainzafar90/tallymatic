import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { formatKarachiTimestamp } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { ReportDateRange } from '../reports/report-date-range';

interface SmsLogPage {
  statuses: string[];
  total: number;
  rows: Array<{ id: string; recipient: string; status: string; createdAt: string; sentAt: string | null }>;
}

const pageSize = 25;

export function SmsLog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['platform', 'reports', 'common']);
  const [status, setStatus] = useUrlParam('smsStatus', '');
  const [fromDate, setFrom] = useUrlParam('smsFrom', '');
  const [toDate, setTo] = useUrlParam('smsTo', '');
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const recipient = useDebouncedValue(search.trim());
  const invalidDate = Boolean(fromDate && toDate && fromDate > toDate);
  const filters = new URLSearchParams({
    limit: String(pageSize), offset: String(page * pageSize),
    ...fromDate && { fromDate }, ...toDate && { toDate }, ...status && { status }, ...recipient && { recipient },
  });
  const query = useQuery({
    queryKey: [...queryKeys.platformOverview, 'sms-log', filters.toString()],
    queryFn: ({ signal }) => requestJson<SmsLogPage>('/api/platform/sms-log?' + filters, { signal }),
    enabled: !invalidDate && recipient === search.trim(), gcTime: 0, retry: false,
  });
  const statuses = new Set(['', ...(query.data?.statuses ?? []), status]);
  const labels = new Map([
    ['', t('smsLog.all')], ['sent', t('status.sent')], ['failed', t('status.failed')],
    ['queued', t('status.queued')], ['delivered', t('status.delivered')],
  ]);
  const busy = query.isPending || recipient !== search.trim();

  function change(setter: (value: string) => void, value: string) {
    setPage(0);
    setter(value);
  }

  return (
    <SheetDialog isOpen title={t('smsLog.title')} subtitle={t('smsLog.notice')} onClose={onClose} size="xl">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <ReportDateRange fromDate={fromDate || undefined} toDate={toDate || undefined} comparative={false} onChange={range => {
            change(setFrom, range.fromDate ?? '');
            setTo(range.toDate ?? '');
          }} />
          <Input type="date" label={t('common:fields.from')} value={fromDate} onChange={e => change(setFrom, e.target.value)} />
          <Input type="date" label={t('common:fields.to')} value={toDate} onChange={e => change(setTo, e.target.value)} />
          <Select label={t('smsLog.status')} value={status} onChange={value => change(setStatus, value)}
            options={[...statuses].map(value => ({ value, label: labels.get(value) ?? value }))} />
          <div className="sm:col-span-2">
            <Input type="search" dir="ltr" label={t('integration.recipient')} value={search} maxLength={180}
              onChange={e => change(setSearch, e.target.value)} />
          </div>
        </div>
        {invalidDate && <p role="alert" className="text-sm text-rose-600">{t('reports:runner.invalidDate')}</p>}
        {!invalidDate && busy && <p role="status" className="text-sm">{t('smsLog.loading')}</p>}
        {query.isError && <QueryErrorState title={t('smsLog.error')} error={query.error} onRetry={() => void query.refetch()} />}
        {!busy && !query.isError && query.data && (
          <>
            <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">{t('smsLog.total', { total: query.data.total })}</p>
            <ul className="divide-y divide-zinc-950/10 dark:divide-white/10">
              {query.data.rows.map(row => (
                <li key={row.id} className="grid gap-2 py-3 text-sm sm:grid-cols-2">
                  <div className="flex items-center gap-2">
                    <strong dir="ltr" className="font-mono-num wrap-anywhere">{row.recipient}</strong>
                    <Badge color={row.status === 'failed' ? 'rose' : 'zinc'}>{labels.get(row.status) ?? row.status}</Badge>
                  </div>
                  <div className="space-y-1 text-xs text-zinc-600 sm:text-end dark:text-zinc-300">
                    <p>{t('smsLog.created')} <time dateTime={row.createdAt}>{formatKarachiTimestamp(row.createdAt)}</time></p>
                    {row.sentAt && <p>{t('smsLog.sent')} <time dateTime={row.sentAt}>{formatKarachiTimestamp(row.sentAt)}</time></p>}
                  </div>
                </li>
              ))}
            </ul>
            <PaginationBar page={page} pageSize={pageSize} total={query.data.total} onPageChange={setPage} />
          </>
        )}
      </div>
    </SheetDialog>
  );
}
