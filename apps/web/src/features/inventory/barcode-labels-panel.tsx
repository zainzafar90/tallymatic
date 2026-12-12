import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { useLabelsPage } from './warehouses.queries';

export interface BarcodeLabelsPanelProps {
  currencyPrefix: string;
}

const LABELS_PAGE_SIZE = 24;

export function BarcodeLabelsPanel({ currencyPrefix }: BarcodeLabelsPanelProps) {
  const { t } = useTranslation('inventory');
  const list = useUrlPagedList('l', LABELS_PAGE_SIZE);
  const query = useLabelsPage(list.params);
  const labels = query.data?.labels ?? [];
  const total = query.data?.totalLabels ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ListSearchInput value={list.search} onChange={list.setSearch} />
        {query.data && (
          <span className="font-mono-num text-xs text-zinc-500">
            {t('warehouses.barcodes.totals', { count: total, units: query.data.totalUnits })}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {labels.length === 0 ? (
          <p className="col-span-full rounded-xl border border-zinc-950/10 bg-white py-10 text-center text-xs text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60">
            {t('warehouses.barcodes.empty')}
          </p>
        ) : (
          labels.map((lbl) => (
            <div key={lbl.lotId} className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-3.5 font-mono-num text-xs dark:border-white/20 dark:bg-zinc-900/60">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-zinc-950 dark:text-white">{lbl.productCode}</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatDisplayCurrency(lbl.salePrice, currencyPrefix)}</span>
              </div>
              <p className="mt-1 truncate font-sans text-xs font-medium text-zinc-800 dark:text-zinc-200">{lbl.productName}</p>
              <p className="mt-1 text-[11px] text-zinc-500">{t('warehouses.barcodes.batch', { lot: [lbl.lotCode, lbl.serialNumber].filter(Boolean).join(' · '), warehouse: lbl.warehouseName, count: lbl.qtyRemaining })}</p>
            </div>
          ))
        )}
      </div>
      <PaginationBar page={list.page} pageSize={LABELS_PAGE_SIZE} total={total} onPageChange={list.setPage} />
    </div>
  );
}
