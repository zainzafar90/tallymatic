import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { WarehousesOverviewDto } from './warehouses.api';

export interface WarehousesLocationsPanelProps {
  warehouses: WarehousesOverviewDto['warehouses'];
  transfers: WarehousesOverviewDto['transfers'];
  currencyPrefix: string;
  isUpdating: boolean;
  onSetDefault: (id: string) => void;
  onToggleStatus: (id: string, status: string) => void;
}

export function WarehousesLocationsPanel({
  warehouses,
  transfers,
  currencyPrefix,
  isUpdating,
  onSetDefault,
  onToggleStatus,
}: WarehousesLocationsPanelProps) {
  const { t } = useTranslation('inventory');

  return (
    <div className="space-y-5">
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
    </div>
  );
}
