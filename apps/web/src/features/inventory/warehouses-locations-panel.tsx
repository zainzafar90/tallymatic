import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { StatusBadge } from '../../components/ui/status-badge';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { TransfersTable } from './transfers-table';
import { useWarehousesPage } from './warehouses.queries';

export interface WarehousesLocationsPanelProps {
  currencyPrefix: string;
  isUpdating: boolean;
  onSetDefault: (id: string) => void;
  onToggleStatus: (id: string, status: string) => void;
}

const LOCATIONS_PAGE_SIZE = 12;

export function WarehousesLocationsPanel({ currencyPrefix, isUpdating, onSetDefault, onToggleStatus }: WarehousesLocationsPanelProps) {
  const { t } = useTranslation('inventory');
  const list = useUrlPagedList('w', LOCATIONS_PAGE_SIZE);
  const query = useWarehousesPage(list.params);
  const warehouses = query.data?.warehouses ?? [];
  const total = query.data?.totalWarehouses ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ListSearchInput value={list.search} onChange={list.setSearch} />
        {query.data && (
          <span className="font-mono-num text-xs text-zinc-500">
            {t('warehouses.locations.totalOnHand', { units: query.data.totalUnitsOnHand, count: total })}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {warehouses.map((wh) => (
          <div key={wh.id} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-xs font-semibold text-zinc-500">{wh.code}</span>
              <div className="flex items-center gap-1">
                {wh.isDefault && <Badge color="emerald">{t('warehouses.locations.default')}</Badge>}
                <StatusBadge status={wh.warehouseType} />
              </div>
            </div>
            <p className="mt-1.5 text-sm font-semibold text-zinc-950 dark:text-white">{wh.name}</p>
            <p className="mt-2 font-mono-num text-lg font-bold text-zinc-900 dark:text-zinc-100">
              {wh.totalUnitsOnHand} <span className="text-xs font-normal text-zinc-500">{t('warehouses.locations.units')}</span>
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {!wh.isDefault && wh.status === 'active' && wh.warehouseType !== 'quarantine_claim' && (
                <Button size="xs" variant="outline" disabled={isUpdating} onClick={() => onSetDefault(wh.id)}>
                  {t('warehouses.locations.setDefault')}
                </Button>
              )}
              {!wh.isDefault && wh.warehouseType !== 'quarantine_claim' && (
                <Button size="xs" variant="ghost" disabled={isUpdating} onClick={() => onToggleStatus(wh.id, wh.status)}>
                  {wh.status === 'active' ? t('warehouses.locations.archive') : t('warehouses.locations.activate')}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>

      <PaginationBar page={list.page} pageSize={LOCATIONS_PAGE_SIZE} total={total} onPageChange={list.setPage} />

      <TransfersTable currencyPrefix={currencyPrefix} />
    </div>
  );
}
