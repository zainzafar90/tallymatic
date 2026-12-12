import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { formatMinor } from '@tezaccount/shared';
import { useEffect } from 'react';
import { ArrowRight, FilePlus2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { queryKeys } from '../../app/query-keys';
import { useUrlParam } from '../../app/url-state';
import { usePageParam } from '../../app/use-page-param';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { StatusBadge } from '../../components/ui/status-badge';
import { useDirectoryPagePending } from '../masters/directory-filters';
import { fetchQuotations } from '../quotations/quotations.api';
import { SalesOrderList } from './sales-order-list';
import { SalesRegisterFilters } from './sales-register-filters';
import { fetchSalesOrders } from './sales.api';
import { useSalesPipelineMutations } from './sales.queries';
import { useSalesRegisterFilters } from './use-sales-register-filters';

export type SalesPipelineTab = 'quotations' | 'orders';

export interface SalesPipelinePageProps {
  initialTab?: SalesPipelineTab;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
  onNavigate?: NavigateFn;
}

export function SalesPipelinePage({
  initialTab = 'quotations', initialAction, actionSeq, onConsumeAction, onNavigate,
}: SalesPipelinePageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const [tab, setTab] = useUrlParam('tab', initialTab);
  const [quotePage, setQuotePage] = usePageParam('quotePage');
  const filters = useSalesRegisterFilters('orders');
  const orders = useQuery({
    queryKey: [...queryKeys.salesPipeline, 'orders', filters.params],
    queryFn: ({ signal }) => fetchSalesOrders(filters.params, signal),
    placeholderData: keepPreviousData,
  });
  const data = orders.data;
  const showQuotes = tab === 'quotations' && data?.totalQuotations !== undefined;
  const quotes = useQuery({
    queryKey: [...queryKeys.salesPipeline, 'quotation-tab', quotePage],
    queryFn: ({ signal }) => fetchQuotations({ limit: 50, offset: quotePage * 50 }, signal),
    enabled: showQuotes,
    placeholderData: keepPreviousData,
  });
  const muts = useSalesPipelineMutations(msg => toast.success(msg), msg => toast.error(msg));
  const canCreate = showQuotes ? data?.canCreateQuote : data?.canCreateOrder;
  const quoteDocType = showQuotes ? 'SQ' : 'SO';

  const pending = useDirectoryPagePending(filters, data?.totalOrders, orders.isPlaceholderData);

  useEffect(() => {
    if (data && initialAction === 'new') {
      onConsumeAction?.();

      if (canCreate) {
        onNavigate?.('sales-quotation-workbench', { quoteDocType });
      }
    }
  }, [initialAction, actionSeq, onConsumeAction, onNavigate, quoteDocType, canCreate, data]);

  if (orders.isPending) {
    return <PageSkeleton variant="table" label={t('pipeline.loadingOrders')} />;
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <SalesRegisterFilters filters={filters} />
        <QueryErrorState title={t('pipeline.loadFailed')} error={orders.error} onRetry={() => void orders.refetch()} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">
            {showQuotes ? t('pipeline.quotations') : t('pipeline.salesOrders')}
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {showQuotes ? t('pipeline.quotationCount', { count: data.totalQuotations }) : (
              <>
                {t('pipeline.orderCount', {
                  orders: t('pipeline.orders', { count: data.totalOrders }),
                  dispatches: t('pipeline.dispatches', { count: data.dispatches.length }),
                })}
                {' · '}{t('common:fields.total')} <bdi>{formatMinor(BigInt(data.totalMinor), currencyPrefix)}</bdi>
              </>
            )}
          </p>
        </div>
        {canCreate && (
          <Button size="sm" variant="primary" onClick={() => onNavigate?.('sales-quotation-workbench', { quoteDocType })}>
            <FilePlus2 className="size-3.5" /> {showQuotes ? t('pipeline.newQuotation') : t('pipeline.newOrder')}
          </Button>
        )}
      </div>
      {data.totalQuotations !== undefined && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant={showQuotes ? 'dark' : 'outline'} onClick={() => setTab('quotations')}>
            {t('pipeline.quotationsTab', { n: data.totalQuotations })}
          </Button>
          <Button size="xs" variant={showQuotes ? 'outline' : 'dark'} onClick={() => setTab('orders')}>
            {t('pipeline.ordersTab', { n: data.totalOrders })}
          </Button>
        </div>
      )}
      {!showQuotes && (
        <>
          <SalesRegisterFilters filters={filters} />
          <SalesOrderList data={data} filters={filters} mutations={muts} refreshing={pending || orders.isFetching} />
        </>
      )}
      {showQuotes && quotes.isPending && <PageSkeleton variant="table" label={t('pipeline.loadingQuotations')} />}
      {showQuotes && quotes.isError && (
        <QueryErrorState title={t('pipeline.loadFailed')} error={quotes.error} onRetry={() => void quotes.refetch()} />
      )}
      {showQuotes && quotes.data && (
        <>
          <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {quotes.data.quotations.length === 0 && <p className="py-8 text-center text-xs text-zinc-500">{t('pipeline.noQuotations')}</p>}
              {quotes.data.quotations.map(q => (
                <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                  <div>
                    <p className="font-semibold text-zinc-950 dark:text-white">{q.docNumber} · {q.customerName}</p>
                    <p className="text-zinc-500"><DateText value={q.docDate} /> · {t('pipeline.lineCount', { count: q.lineCount })}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num font-semibold">{formatDisplayCurrency(q.total, currencyPrefix)}</span>
                    <StatusBadge status={q.status} />
                    {data.canCreateOrder && (q.status === 'in_progress' || q.status === 'accepted') && (
                      <Button size="xs" variant="primary" disabled={muts.convertQuote.isPending || quotes.isFetching} onClick={() => muts.convertQuote.mutate(q.id)}>
                        {t('pipeline.convertToOrder')} <ArrowRight className="size-3 rtl:rotate-180" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <PaginationBar page={quotePage} pageSize={50} total={quotes.data.totalQuotations} onPageChange={setQuotePage} />
        </>
      )}
    </div>
  );
}
