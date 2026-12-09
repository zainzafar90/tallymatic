import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { DateText } from '../../components/ui/date-text';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { TableContainer } from '../../components/ui/table-container';
import { useTransfersPage } from './warehouses.queries';

export interface TransfersTableProps {
  currencyPrefix: string;
}

const TRANSFERS_PAGE_SIZE = 25;

export function TransfersTable({ currencyPrefix }: TransfersTableProps) {
  const { t } = useTranslation('inventory');
  const list = useUrlPagedList('t', TRANSFERS_PAGE_SIZE);
  const query = useTransfersPage(list.params);
  const transfers = query.data?.transfers ?? [];
  const total = query.data?.totalTransfers ?? 0;
  const totalCost = query.data?.filteredTotalCost ?? null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ListSearchInput value={list.search} onChange={list.setSearch} />
        {totalCost !== null && (
          <span className="font-mono-num text-xs text-zinc-500">
            {t('warehouses.locations.transfersTotal', { count: total, amount: formatDisplayCurrency(totalCost, currencyPrefix) })}
          </span>
        )}
      </div>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">{t('warehouses.locations.columns.ref')}</th>
              <th className="px-4 py-2.5 text-start">{t('warehouses.locations.columns.date')}</th>
              <th className="px-4 py-2.5 text-start">{t('warehouses.locations.columns.product')}</th>
              <th className="px-4 py-2.5 text-start">{t('warehouses.locations.columns.route')}</th>
              <th className="px-4 py-2.5 text-end">{t('warehouses.locations.columns.qty')}</th>
              <th className="px-4 py-2.5 text-end">{t('warehouses.locations.columns.value')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {transfers.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                  {t('warehouses.locations.empty')}
                </td>
              </tr>
            ) : (
              transfers.map((tr) => (
                <tr key={tr.id}>
                  <td className="px-4 py-2.5 font-mono-num font-semibold">{tr.transferNumber}</td>
                  <td className="px-4 py-2.5 font-mono-num text-zinc-500"><DateText value={tr.transferDate} /></td>
                  <td className="px-4 py-2.5 font-medium">{tr.productName}</td>
                  <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-300">{tr.fromWarehouseName} <span className="inline-block rtl:rotate-180">&rarr;</span> {tr.toWarehouseName}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{tr.qtyBase}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatDisplayCurrency(tr.totalCost, currencyPrefix)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>
      <PaginationBar page={list.page} pageSize={TRANSFERS_PAGE_SIZE} total={total} onPageChange={list.setPage} />
    </div>
  );
}
