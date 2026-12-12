import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatKarachiTimestamp } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { SECTION_PATHS } from '../../app/section-paths';
import { useActiveBranch } from '../../app/use-active-branch';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { useUrlParam } from '../../app/url-state';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { resolveStatusBadge, StatusBadge } from '../../components/ui/status-badge';
import { ReportDateRange } from '../reports/report-date-range';
import { shopifyOrderValue } from './shopify-order-value';

interface OrderValue {
  status: string;
  currencyCode: string;
  totalMinor: string;
}

interface ShopifyPage {
  statuses: string[];
  total: number;
  summary: Array<OrderValue & { count: number }>;
  rows: Array<OrderValue & { docNumber: string; docDate: string; shopifyNumber: string; receivedAt: string }>;
}

const pageSize = 25;

export function ShopifyOrders({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['platform', 'reports', 'common']);
  const { t: common } = useTranslation('common');
  const { activeBranch, branches } = useActiveBranch();
  const [status, setStatus] = useUrlParam('websiteStatus', '');
  const [fromDate, setFrom] = useUrlParam('websiteFrom', '');
  const [toDate, setTo] = useUrlParam('websiteTo', '');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const q = useDebouncedValue(search.trim());
  const invalid = Boolean(fromDate && toDate && fromDate > toDate);
  const branch = activeBranch ?? branches[0];
  const branchId = branch?.id;
  const params = new URLSearchParams({
    limit: String(pageSize), offset: String(page * pageSize),
    ...fromDate && { fromDate }, ...toDate && { toDate }, ...status && { status }, ...q && { q },
  });
  const query = useQuery({
    queryKey: [...queryKeys.platformOverview, 'shopify-orders', branchId, params.toString()],
    queryFn: ({ signal }) => requestJson<ShopifyPage>('/api/platform/shopify-orders?' + params, { signal, branchId }),
    enabled: Boolean(branchId) && !invalid && q === search.trim(), gcTime: 0, retry: false,
  });
  const busy = q !== search.trim() || query.isPending;
  const data = !invalid && !busy && !query.isError ? query.data : undefined;
  const statuses = new Set(['', ...(data?.statuses ?? []), status]);
  const amount = (order: OrderValue) => shopifyOrderValue(order, t('website.minor'));

  function change(setter: (value: string) => void, value: string) {
    setPage(0);
    setter(value);
  }

  return (
    <SheetDialog isOpen title={t('website.overview')} subtitle={t('website.notice')} size="xl" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 min-[370px]:grid-cols-2 sm:grid-cols-3">
          <div className="min-[370px]:col-span-2 sm:col-span-1">
            <ReportDateRange fromDate={fromDate || undefined} toDate={toDate || undefined} comparative={false} onChange={range => {
              change(setFrom, range.fromDate ?? '');
              setTo(range.toDate ?? '');
            }} />
          </div>
          <DatePicker compact label={t('common:fields.from')} value={fromDate} onChange={value => change(setFrom, value)} />
          <DatePicker compact label={t('common:fields.to')} value={toDate} onChange={value => change(setTo, value)} />
          <div className="min-[370px]:col-span-2 sm:col-span-1">
            <Select label={t('website.status')} value={status} onChange={value => change(setStatus, value)}
              options={[...statuses].map(value => ({ value, label: value ? resolveStatusBadge(value, common).label : t('website.all') }))} />
          </div>
          <div className="min-[370px]:col-span-2">
            <Input type="search" dir="ltr" label={t('website.search')} value={search} maxLength={64}
              onChange={e => change(setSearch, e.target.value)} />
          </div>
        </div>
        {invalid && <p role="alert" className="text-sm text-rose-600">{t('reports:runner.invalidDate')}</p>}
        {!branch && <p role="alert" className="text-sm">{t('website.noBranch')}</p>}
        {branch && !branch.isDefault && <p className="text-sm">{t('website.defaultBranch')}</p>}
        {branch && !invalid && busy && <p role="status" className="text-sm">{t('website.loading')}</p>}
        {!invalid && !busy && query.isError && <QueryErrorState title={t('website.error')} error={query.error} onRetry={() => void query.refetch()} />}
        {data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className="text-sm font-semibold">{t('website.linked')} · {data.total} · {branch?.name}</p>
              <Button size="xs" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
                <RefreshCw className="size-3.5" /> {t('website.refresh')}
              </Button>
            </div>
            {data.total === 0 && <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('website.empty')}</p>}
            <div role="group" aria-label={t('website.values')} className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {data.summary.map(group => (
                <div key={group.status + group.currencyCode} className="rounded-xl bg-zinc-50 p-3 ring-1 ring-zinc-950/10 dark:bg-white/5 dark:ring-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <StatusBadge status={group.status} />
                    <span className="font-mono-num">{group.count}</span>
                  </div>
                  <p dir="ltr" className="font-mono-num mt-2 text-sm font-semibold wrap-anywhere">{amount(group)}</p>
                </div>
              ))}
            </div>
            <ul className="divide-y divide-zinc-950/10 dark:divide-white/10">
              {data.rows.map(row => (
                <li key={row.docNumber} className="grid gap-2 py-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <strong dir="ltr" className="wrap-anywhere">{row.shopifyNumber}</strong>
                      <a className="wrap-anywhere text-emerald-700 underline underline-offset-2 dark:text-emerald-300"
                        href={SECTION_PATHS['sales-orders'] + '?q=' + encodeURIComponent(row.docNumber)}>{row.docNumber}</a>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-300">{t('website.date')} <DateText value={row.docDate} /></p>
                  </div>
                  <div className="space-y-1 sm:text-end">
                    <div className="flex flex-wrap items-center gap-2 text-sm sm:justify-end">
                      <StatusBadge status={row.status} />
                      <strong dir="ltr" className="font-mono-num wrap-anywhere">{amount(row)}</strong>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-300">
                      {t('website.received')} <time dateTime={row.receivedAt}>{formatKarachiTimestamp(row.receivedAt)} PKT</time>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <PaginationBar page={page} pageSize={pageSize} total={data.total} onPageChange={setPage} />
          </>
        )}
      </div>
    </SheetDialog>
  );
}
