import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { TableContainer } from '../../components/ui/table-container';
import { useStockAdjustments } from './warehouses.queries';

export interface StockAdjustmentsTableProps {
  currencyPrefix: string;
}

const ADJUSTMENTS_PAGE_SIZE = 25;

export function StockAdjustmentsTable({ currencyPrefix }: StockAdjustmentsTableProps) {
  const { t } = useTranslation('inventory');
  const list = useUrlPagedList('a', ADJUSTMENTS_PAGE_SIZE);
  const query = useStockAdjustments(list.params);
  const adjustments = query.data?.adjustments ?? [];
  const total = query.data?.totalAdjustments ?? 0;
  const totalValue = query.data?.filteredTotalValue ?? null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('adjustments.history', { count: total })}</h3>
        <ListSearchInput value={list.search} onChange={list.setSearch} />
      </div>
      {totalValue !== null && (
        <p className="font-mono-num text-xs text-zinc-500">
          {t('adjustments.filteredTotal', { count: total, amount: formatDisplayCurrency(totalValue, currencyPrefix) })}
        </p>
      )}
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2 text-start">{t('adjustments.columns.ref')}</th>
              <th className="px-3 py-2 text-start">{t('adjustments.columns.date')}</th>
              <th className="px-3 py-2 text-start">{t('adjustments.columns.itemType')}</th>
              <th className="px-3 py-2 text-end">{t('adjustments.columns.value')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {adjustments.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-5 text-center text-zinc-500">
                  {t('adjustments.empty')}
                </td>
              </tr>
            ) : (
              adjustments.map((adj) => (
                <tr key={adj.id}>
                  <td className="px-3 py-2 font-mono-num font-semibold" dir="ltr">{adj.voucherNo}</td>
                  <td className="px-3 py-2 font-mono-num text-zinc-500"><DateText value={adj.date} /></td>
                  <td className="px-3 py-2">
                    <Badge color={adj.direction === 'in' ? 'emerald' : 'amber'} className="me-1.5 text-[10px]">
                      {adj.direction === 'in' ? t('adjustments.stockIn') : t('adjustments.stockOut')}
                    </Badge>
                    <span className="text-zinc-800 dark:text-zinc-200">{adj.productName}</span>
                  </td>
                  <td className="px-3 py-2 text-end font-mono-num font-semibold">
                    {adj.value === null ? t('adjustments.hidden') : formatDisplayCurrency(adj.value, currencyPrefix)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>
      <PaginationBar page={list.page} pageSize={ADJUSTMENTS_PAGE_SIZE} total={total} onPageChange={list.setPage} />
    </div>
  );
}
