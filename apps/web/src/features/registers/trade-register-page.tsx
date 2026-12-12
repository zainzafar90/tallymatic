import { useTranslation } from 'react-i18next';
import { formatMinor, type TradeArea, type TradeKind, type TradeRegister, type TradeRow } from '@tezaccount/shared';
import type { AppSection, NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { useRegisterColumns } from '../views/register-columns';
import { StatusBadge } from '../../components/ui/status-badge';
import { TradeRegisterFilters } from './trade-register-filters';
import { useTradeRegister } from './use-trade-register';

const source: Record<TradeKind, AppSection> = {
  SI: 'sales-invoices', SC: 'sales-returns', SR: 'sales-receipts',
  VI: 'purchases', VC: 'purchases', VP: 'purchase-payments', VPW: 'purchase-payments',
};

function amount(value: string | null) {
  return value === null ? '—' : formatMinor(BigInt(value), '').trim();
}

interface TableProps {
  register: TradeRegister;
  layout: ReturnType<typeof useRegisterColumns>;
  onNavigate: NavigateFn;
}

function TradeTable({ register, layout, onNavigate }: TableProps) {
  const { t } = useTranslation('nav');
  const columns = layout.keys.filter((key): key is keyof typeof cellClasses => Object.hasOwn(cellClasses, key));

  function content(row: TradeRow, key: typeof columns[number]) {
    switch (key) {
      case 'kind':
        return t(`trade.${row.kind}`);
      case 'status':
        return <StatusBadge status={row.status} />;
      case 'party':
        return (
          <>
            <span className="font-medium">{row.party}</span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">{row.account}</span>
          </>
        );
      case 'number':
        return (
          <>
            <button type="button" className="cursor-pointer text-start font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
              aria-label={t('trade.open', { number: row.number })} onClick={() => onNavigate(source[row.kind], {
                q: row.number, numberFrom: row.number, numberTo: row.number,
              })}>
              {row.number}
            </button>
            {row.reference && <span className="block text-xs text-zinc-500 dark:text-zinc-400">{row.reference}</span>}
          </>
        );
      case 'total':
      case 'remaining':
        return (
          <span className="font-mono-num">
            <span className="me-1 text-zinc-500 lg:hidden">{layout.label(key) ?? t(`trade.${key}`)}</span>
            <bdi>{row.currency !== register.currency && register.currency + ' '}{amount(key === 'total' ? row.totalMinor : row.remainingMinor)}</bdi>
          </span>
        );
      default:
        return row[key];
    }
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900">
      <table style={layout.style} className="block w-full text-start text-sm text-zinc-800 max-lg:w-full! max-lg:min-w-0! lg:table dark:text-zinc-200">
        {layout.widths}
        <thead className="hidden bg-zinc-50 text-xs text-zinc-500 lg:table-header-group dark:bg-white/5 dark:text-zinc-300">
          <tr>{layout.headers}</tr>
        </thead>
        <tbody className="block divide-y divide-zinc-950/10 lg:table-row-group dark:divide-white/10">
          {register.rows.map(row => (
            <tr key={row.kind + row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3 hover:bg-zinc-50 lg:table-row dark:hover:bg-white/5">
              {columns.map(key => (
                <td key={key} className={cellClasses[key] + ' min-w-0 wrap-anywhere lg:table-cell lg:px-3 lg:py-3.5'}>
                  {layout.label(key) && key !== 'total' && key !== 'remaining' && (
                    <span className="me-1 text-xs text-zinc-500 lg:hidden">{layout.label(key)}</span>
                  )}
                  {content(row, key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const cellClasses = {
  date: 'order-1 text-xs tabular-nums text-zinc-500 dark:text-zinc-400',
  kind: 'order-2 text-end text-xs lg:text-start',
  number: 'order-3 font-mono-num',
  party: 'order-5',
  status: 'order-4 text-end lg:text-start',
  currency: 'order-7 text-xs text-zinc-500 dark:text-zinc-400',
  total: 'order-6 text-end font-semibold',
  remaining: 'order-8 text-end',
};

export function TradeRegisterPage({ area, onNavigate }: { area: TradeArea; onNavigate: NavigateFn }) {
  const { t } = useTranslation('nav');
  const filters = useTradeRegister(area);
  const { query, summary, page, pageSize, setPage } = filters;
  const data = query.data;
  const layout = useRegisterColumns(area === 'sales' ? 'sales-all' : 'purchases-all', {
    sortBy: filters.sortBy, sortDir: filters.sortDir, onSort: filters.handleSort,
    hideCost: data?.hideCost || !filters.sortKeys.includes('total'),
  });
  const note = data?.hideCost ? t('trade.hidden') : t('trade.notice', { currency: data?.currency });

  if (summary.isError && !summary.data) {
    return <QueryErrorState title={t('trade.error')} error={summary.error} onRetry={() => void summary.refetch()} />;
  }

  return (
    <div className="space-y-4">
      <SectionHeader title={t(`trade.${area}`)} subtitle={data ? note : t('trade.loading')}
        badge={data && <span className="text-xs text-zinc-500">{t('trade.documents', { count: data.count })}</span>} />
      <TradeRegisterFilters filters={filters} />
      {data && layout.editor}
      {query.isError && <QueryErrorState title={t('trade.error')} error={query.error} onRetry={() => void query.refetch()} />}
      {query.isPending && <PageSkeleton variant="table" label={t('trade.loading')} />}
      {data && data.rows.length > 0 && (
        <>
          <TradeTable register={data} layout={layout} onNavigate={onNavigate} />
          <PaginationBar page={page} pageSize={pageSize} total={data.count} onPageChange={setPage} />
        </>
      )}
      {data && data.rows.length === 0 && (
        <div className="space-y-3 py-12 text-center text-sm text-zinc-500">
          <p>{t('trade.empty')}</p>
          {page > 0 && <Button size="sm" variant="outline" onClick={() => setPage(0)}>{t('trade.reset')}</Button>}
        </div>
      )}
    </div>
  );
}
