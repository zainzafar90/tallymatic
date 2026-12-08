import { formatCurrency } from '../../app/format-currency';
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
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {warehouses.map((wh) => (
          <div key={wh.id} className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-xs font-semibold text-zinc-500">{wh.code}</span>
              <div className="flex items-center gap-1">
                {wh.isDefault && <Badge color="emerald">Default</Badge>}
                <StatusBadge status={wh.warehouseType} />
              </div>
            </div>
            <p className="mt-1.5 text-sm font-semibold text-zinc-950 dark:text-white">{wh.name}</p>
            <p className="mt-2 font-mono-num text-lg font-bold text-zinc-900 dark:text-zinc-100">
              {wh.totalUnitsOnHand} <span className="text-xs font-normal text-zinc-500">units</span>
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {!wh.isDefault && wh.status === 'active' && wh.warehouseType !== 'quarantine_claim' && (
                <Button size="xs" variant="outline" disabled={isUpdating} onClick={() => onSetDefault(wh.id)}>
                  Set Default
                </Button>
              )}
              {!wh.isDefault && wh.warehouseType !== 'quarantine_claim' && (
                <Button size="xs" variant="ghost" disabled={isUpdating} onClick={() => onToggleStatus(wh.id, wh.status)}>
                  {wh.status === 'active' ? 'Archive' : 'Activate'}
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
              <th className="px-4 py-2.5 text-start">Ref</th>
              <th className="px-4 py-2.5 text-start">Date</th>
              <th className="px-4 py-2.5 text-start">Product</th>
              <th className="px-4 py-2.5 text-start">Route</th>
              <th className="px-4 py-2.5 text-end">Qty</th>
              <th className="px-4 py-2.5 text-end">Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {transfers.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
                  No warehouse transfers recorded yet.
                </td>
              </tr>
            ) : (
              transfers.map((tr) => (
                <tr key={tr.id}>
                  <td className="px-4 py-2.5 font-mono-num font-semibold">{tr.transferNumber}</td>
                  <td className="px-4 py-2.5 font-mono-num text-zinc-500"><DateText value={tr.transferDate} /></td>
                  <td className="px-4 py-2.5 font-medium">{tr.productName}</td>
                  <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-300">{tr.fromWarehouseName} &rarr; {tr.toWarehouseName}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{tr.qtyBase}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(tr.totalCost, currencyPrefix)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>
    </div>
  );
}
