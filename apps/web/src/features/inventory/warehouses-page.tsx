import { useState } from 'react';
import { ArrowRightLeft, PackagePlus, Printer, Warehouse } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { WarehouseActionDrawer, type WarehouseDrawerKind } from './warehouse-action-drawer';
import { useWarehousesOverview } from './warehouses.queries';

export function WarehousesPage() {
  const [drawerKind, setDrawerKind] = useState<WarehouseDrawerKind | null>(null);
  const { t } = useLocale();
  const query = useWarehousesOverview();

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading warehouses & multi-UOM...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load multi-warehouse overview.
      </div>
    );
  }

  const data = query.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Multi-Warehouse, Transfers & Multi-UOM"
        subtitle="FIFO & Dual-Clock warranty-preserving transfers across godowns, POS counters, and barcode/QR shelf labels"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('uom')}>
              <PackagePlus className="size-4" />
              <span>Add UOM</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('warehouse')}>
              <Warehouse className="size-4" />
              <span>New Warehouse</span>
            </Button>
            <Button size="sm" onClick={() => setDrawerKind('transfer')}>
              <ArrowRightLeft className="size-4" />
              <span>Transfer Stock</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.warehouses.map((wh) => (
          <div
            key={wh.id}
            className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-num text-xs font-semibold text-zinc-500">{wh.code}</span>
              <Badge color={wh.warehouseType === 'quarantine_claim' ? 'rose' : 'emerald'}>
                {wh.warehouseType.replace('_', ' ')}
              </Badge>
            </div>
            <p className="mt-1.5 text-sm font-semibold text-zinc-950 dark:text-white">{wh.name}</p>
            <p className="mt-2 font-mono-num text-lg font-bold text-zinc-900 dark:text-zinc-100">
              {wh.totalUnitsOnHand} <span className="text-xs font-normal text-zinc-500">units</span>
            </p>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Recent Warehouse Transfers</h3>
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2.5 text-start">Ref</th>
                <th className="px-4 py-2.5 text-start">Date</th>
                <th className="px-4 py-2.5 text-start">Product</th>
                <th className="px-4 py-2.5 text-start">Route</th>
                <th className="px-4 py-2.5 text-end">Base Qty</th>
                <th className="px-4 py-2.5 text-end">FIFO Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.transfers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-5 text-center text-zinc-500">
                    No inter-warehouse transfers yet.
                  </td>
                </tr>
              ) : (
                data.transfers.map((tr) => (
                  <tr key={tr.id}>
                    <td className="px-4 py-2.5 font-mono-num font-semibold">{tr.transferNumber}</td>
                    <td className="px-4 py-2.5 font-mono-num text-zinc-500">{tr.transferDate}</td>
                    <td className="px-4 py-2.5 font-medium">{tr.productName}</td>
                    <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-300">
                      {tr.fromWarehouseName} &rarr; {tr.toWarehouseName}
                    </td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{tr.qtyBase}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(tr.totalCost, t.currencyPrefix)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
            Shelf Barcode &amp; QR Warranty Labels ({data.labels.length})
          </h3>
          <Button size="xs" variant="outline" onClick={() => window.print()}>
            <Printer className="size-3.5" />
            <span>Print Label Sheet</span>
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.labels.slice(0, 12).map((lbl) => (
            <div
              key={lbl.lotId}
              className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-3.5 font-mono-num text-xs dark:border-white/20 dark:bg-zinc-900/60"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-zinc-950 dark:text-white">{lbl.productCode}</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(lbl.salePrice, t.currencyPrefix)}
                </span>
              </div>
              <p className="mt-1 truncate font-sans text-xs font-medium text-zinc-800 dark:text-zinc-200">
                {lbl.productName}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                Lot: {lbl.lotCode} · {lbl.warehouseName} ({lbl.qtyRemaining})
              </p>
              <p className="mt-1 rounded bg-zinc-950/5 px-2 py-1 text-[10px] tracking-wider text-zinc-700 dark:bg-white/10 dark:text-zinc-300">
                {lbl.qrPayload}
              </p>
            </div>
          ))}
        </div>
      </div>

      <WarehouseActionDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
    </div>
  );
}
