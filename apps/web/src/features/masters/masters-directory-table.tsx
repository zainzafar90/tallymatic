import { ArrowRightLeft, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { DirectoryRow } from './masters-directory-rows';
import { useMasterCardPrint } from './use-master-card-print';

export interface MastersDirectoryTableProps {
  rows: DirectoryRow[];
  pending?: boolean;
  isProducts: boolean;
  sortable?: boolean;
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
  currencyPrefix: string;
  onEdit: (row: DirectoryRow) => void;
  onTransfer?: (row: DirectoryRow) => void;
  onToggleStatus: (row: DirectoryRow) => void;
}

export function MastersDirectoryTable({
  rows, pending,
  isProducts,
  sortable = false,
  sortBy,
  sortDir = 'asc',
  onSort,
  currencyPrefix,
  onEdit,
  onTransfer,
  onToggleStatus,
}: MastersDirectoryTableProps) {
  const { t } = useTranslation(['masters', 'common']);
  const cards = useMasterCardPrint();

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            {sortable && onSort ? (
              <>
                <SortableHeader label={t('common:fields.code')} sortKey="code" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                <SortableHeader label={t('common:fields.name')} sortKey="name" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
              </>
            ) : (
              <>
                <th className="px-4 py-3 text-start">{t('common:fields.code')}</th>
                <th className="px-4 py-3 text-start">{t('common:fields.name')}</th>
              </>
            )}
            {isProducts ? (
              <>
                {sortable && onSort ? (
                  <SortableHeader label={t('masters:table.category')} sortKey="category" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                ) : (
                  <th className="px-4 py-3 text-start">{t('masters:table.category')}</th>
                )}
                {sortable && onSort ? (
                  <>
                    <SortableHeader label={t('masters:table.salePrice')} sortKey="salePrice" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} />
                    <SortableHeader label={t('masters:table.qtyOnHand')} sortKey="stockOnHand" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} />
                  </>
                ) : (
                  <>
                    <th className="px-4 py-3 text-end">{t('masters:table.salePrice')}</th>
                    <th className="px-4 py-3 text-end">{t('masters:table.qtyOnHand')}</th>
                  </>
                )}
              </>
            ) : (
              <th className="px-4 py-3 text-start">{t('masters:table.details')}</th>
            )}
            {sortable && onSort ? (
              <SortableHeader label={t('common:fields.status')} sortKey="status" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
            ) : (
              <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
            )}
            <th className="px-4 py-3 text-end">{t('masters:table.action')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={isProducts ? 7 : 5} className="px-4 py-8 text-center text-xs text-zinc-500">
                {pending ? t('masters:page.loading') : t('masters:table.empty')}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id}>
                <td className="px-4 py-3 text-xs text-zinc-500">
                  <span className="block font-mono-num">{row.code}</span>
                  {cards.button(row.entity, row.id, row.code)}
                </td>
                <td className="px-4 py-3 font-medium text-zinc-950 dark:text-white">{row.name}</td>
                {isProducts ? (
                  <>
                    <td className="px-4 py-3 text-xs text-zinc-500">{row.categoryLabel ?? '—'}</td>
                    <td className="px-4 py-3 text-end font-mono-num text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {formatDisplayCurrency(row.salePrice ?? 0, currencyPrefix)}
                    </td>
                    <td className="px-4 py-3 text-end font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                      {row.qtyOnHand ?? 0}
                    </td>
                  </>
                ) : (
                  <td className="px-4 py-3 text-xs text-zinc-500">{row.details}</td>
                )}
                <td className="px-4 py-3"><StatusBadge status={row.status} /></td>
                <td className="px-4 py-3 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <Button size="xs" variant="outline" onClick={() => onEdit(row)}>
                      <Pencil className="size-3" /> {t('common:actions.edit')}
                    </Button>
                    {isProducts && onTransfer && row.entity === 'products' && (
                      <Button size="xs" variant="outline" onClick={() => onTransfer(row)}>
                        <ArrowRightLeft className="size-3" /> {t('masters:table.transfer')}
                      </Button>
                    )}
                    <Button size="xs" variant="ghost" onClick={() => onToggleStatus(row)}>
                      {row.status === 'active' ? t('masters:table.archive') : t('masters:table.unarchive')}
                    </Button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      {cards.preview}
    </TableContainer>
  );
}
