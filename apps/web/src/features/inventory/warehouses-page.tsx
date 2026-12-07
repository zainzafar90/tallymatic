import { useEffect, useState } from 'react';
import { ArrowRightLeft, Boxes, PackagePlus, Printer, SlidersHorizontal, Warehouse } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { InventoryExtrasPanels } from './inventory-extras-panels';
import { StockAdjustmentDrawer, type InventoryExtraDrawerKind } from './stock-adjustment-drawer';
import { WarehouseActionDrawer, type WarehouseDrawerKind } from './warehouse-action-drawer';
import { useStockAdjustments, useWarehouseMutations, useWarehousesOverview } from './warehouses.queries';

export interface WarehousesPageProps {
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function WarehousesPage({ initialAction, actionSeq, onConsumeAction }: WarehousesPageProps) {
  const [drawerKind, setDrawerKind] = useState<WarehouseDrawerKind | null>(null);
  const [extraKind, setExtraKind] = useState<InventoryExtraDrawerKind | null>(null);
  const [labelsPdfOpen, setLabelsPdfOpen] = useState(false);
  const { t } = useLocale();
  const query = useWarehousesOverview();
  const adjQuery = useStockAdjustments();
  const { updateWarehouse } = useWarehouseMutations();

  useEffect(() => {
    if (initialAction === 'new') {
      setDrawerKind('transfer');
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading warehouses and stock locations...</div>;
  }

  if (query.isError || !query.data) {
    return <QueryErrorState title="Failed to load warehouses" error={query.error} onRetry={() => void query.refetch()} />;
  }

  const data = query.data;

  async function handleSetDefault(id: string) {
    try {
      await updateWarehouse.mutateAsync({ id, payload: { isDefault: true } });
      toast.success('Updated default warehouse');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function handleToggleWarehouse(id: string, status: string) {
    const next = status === 'active' ? 'inactive' : 'active';

    try {
      await updateWarehouse.mutateAsync({ id, payload: { status: next } });
      toast.success(`Warehouse marked ${next}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Warehouses, Stock Adjustments & Pack Sizes"
        subtitle="Manage locations, stock transfers, stock count adjustments, pack conversions, and printable barcode labels."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setExtraKind('adjustment')}>
              <SlidersHorizontal className="size-4" /> Stock Adjustment
            </Button>
            <Button size="sm" variant="outline" onClick={() => setExtraKind('product_uom')}>
              <Boxes className="size-4" /> Pack Size
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('uom')}>
              <PackagePlus className="size-4" /> Add Unit
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerKind('warehouse')}>
              <Warehouse className="size-4" /> New Warehouse
            </Button>
            <Button size="sm" variant="primary" onClick={() => setDrawerKind('transfer')}>
              <ArrowRightLeft className="size-4" /> Transfer Stock
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.warehouses.map((wh) => (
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
                <Button size="xs" variant="outline" disabled={updateWarehouse.isPending} onClick={() => void handleSetDefault(wh.id)}>
                  Set Default
                </Button>
              )}
              {!wh.isDefault && wh.warehouseType !== 'quarantine_claim' && (
                <Button size="xs" variant="outline" disabled={updateWarehouse.isPending} onClick={() => void handleToggleWarehouse(wh.id, wh.status)}>
                  {wh.status === 'active' ? 'Archive' : 'Activate'}
                </Button>
              )}
            </div>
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
                <th className="px-4 py-2.5 text-end">Quantity</th>
                <th className="px-4 py-2.5 text-end">Stock Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.transfers.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-5 text-center text-zinc-500">No warehouse transfers recorded yet.</td></tr>
              ) : (
                data.transfers.map((tr) => (
                  <tr key={tr.id}>
                    <td className="px-4 py-2.5 font-mono-num font-semibold">{tr.transferNumber}</td>
                    <td className="px-4 py-2.5 font-mono-num text-zinc-500"><DateText value={tr.transferDate} /></td>
                    <td className="px-4 py-2.5 font-medium">{tr.productName}</td>
                    <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-300">{tr.fromWarehouseName} &rarr; {tr.toWarehouseName}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{tr.qtyBase}</td>
                    <td className="px-4 py-2.5 text-end font-mono-num">{formatCurrency(tr.totalCost, t.currencyPrefix)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableContainer>
      </div>

      <InventoryExtrasPanels adjustments={adjQuery.data?.adjustments ?? []} productUoms={data.productUoms} currencyPrefix={t.currencyPrefix} />

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
            Shelf Barcode &amp; Warranty Labels ({data.labels.length})
          </h3>
          <Button size="xs" variant="outline" onClick={() => setLabelsPdfOpen(true)} disabled={data.labels.length === 0}>
            <Printer className="size-3.5" /> Print Labels (PDF)
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.labels.slice(0, 12).map((lbl) => (
            <div key={lbl.lotId} className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-3.5 font-mono-num text-xs dark:border-white/20 dark:bg-zinc-900/60">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-zinc-950 dark:text-white">{lbl.productCode}</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatCurrency(lbl.salePrice, t.currencyPrefix)}</span>
              </div>
              <p className="mt-1 truncate font-sans text-xs font-medium text-zinc-800 dark:text-zinc-200">{lbl.productName}</p>
              <p className="mt-1 text-[11px] text-zinc-500">Batch: {lbl.lotCode} · {lbl.warehouseName} ({lbl.qtyRemaining} units)</p>
            </div>
          ))}
        </div>
      </div>

      <WarehouseActionDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
      {extraKind && <StockAdjustmentDrawer key={extraKind} kind={extraKind} data={data} onClose={() => setExtraKind(null)} />}
      <VoucherPdfModal
        isOpen={labelsPdfOpen}
        title="Printable Shelf & Warranty Labels"
        basePdfUrl="/api/inventory/labels/pdf"
        filename="shelf-labels"
        supportsThermal={false}
        onClose={() => setLabelsPdfOpen(false)}
      />
    </div>
  );
}
