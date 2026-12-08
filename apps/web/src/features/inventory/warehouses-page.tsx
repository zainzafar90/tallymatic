import { useEffect, useState } from 'react';
import { ArrowRightLeft, Boxes, PackagePlus, Printer, SlidersHorizontal, Warehouse } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { InventoryExtrasPanels } from './inventory-extras-panels';
import { StockAdjustmentDrawer, type InventoryExtraDrawerKind } from './stock-adjustment-drawer';
import { WarehouseActionDrawer, type WarehouseDrawerKind } from './warehouse-action-drawer';
import { WarehousesLocationsPanel } from './warehouses-locations-panel';
import { useStockAdjustments, useWarehouseMutations, useWarehousesOverview } from './warehouses.queries';

export type WarehousesViewTab = 'warehouses' | 'adjustments' | 'barcodes';

export interface WarehousesPageProps {
  initialTab?: WarehousesViewTab;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const VIEW_TITLES: Record<WarehousesViewTab, string> = {
  warehouses: 'Warehouses',
  adjustments: 'Stock Adjustments',
  barcodes: 'Print Barcodes',
};
const PRIMARY_LABELS: Record<WarehousesViewTab, string> = {
  warehouses: 'Transfer Stock',
  adjustments: 'New Adjustment',
  barcodes: 'Print Labels (PDF)',
};

export function WarehousesPage({
  initialTab = 'warehouses',
  initialAction,
  actionSeq,
  onConsumeAction,
}: WarehousesPageProps) {
  const [tab, setTab] = useState<WarehousesViewTab>(initialTab);
  const [drawerKind, setDrawerKind] = useState<WarehouseDrawerKind | null>(null);
  const [extraKind, setExtraKind] = useState<InventoryExtraDrawerKind | null>(null);
  const [labelsPdfOpen, setLabelsPdfOpen] = useState(false);
  const { t } = useLocale();
  const query = useWarehousesOverview();
  const adjQuery = useStockAdjustments();
  const { updateWarehouse } = useWarehouseMutations();

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, actionSeq]);

  useEffect(() => {
    if (initialAction === 'new') {
      setDrawerKind('transfer');
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading stock locations...</div>;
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

  function handlePrimaryAction() {
    if (tab === 'adjustments') {
      setExtraKind('adjustment');
    } else if (tab === 'barcodes') {
      setLabelsPdfOpen(true);
    } else {
      setDrawerKind('transfer');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{VIEW_TITLES[tab]}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {data.warehouses.length} location(s) · {adjQuery.data?.adjustments.length ?? 0} adjustment(s) · {data.labels.length} label(s)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label="More"
            items={[
              { label: 'Stock Adjustment', icon: <SlidersHorizontal className="size-3.5 text-zinc-400" />, onClick: () => setExtraKind('adjustment') },
              { label: 'Transfer Stock', icon: <ArrowRightLeft className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('transfer') },
              { label: 'New Warehouse', icon: <Warehouse className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('warehouse') },
              { label: 'Pack Size Conversion', icon: <Boxes className="size-3.5 text-zinc-400" />, onClick: () => setExtraKind('product_uom') },
              { label: 'Add Unit (UOM)', icon: <PackagePlus className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('uom') },
            ]}
          />
          <Button size="sm" variant="primary" onClick={handlePrimaryAction} disabled={tab === 'barcodes' && data.labels.length === 0}>
            {tab === 'barcodes' ? <Printer className="size-3.5" /> : <SlidersHorizontal className="size-3.5" />}
            <span>{PRIMARY_LABELS[tab]}</span>
          </Button>
        </div>
      </div>

      {tab === 'warehouses' && (
        <WarehousesLocationsPanel
          warehouses={data.warehouses}
          transfers={data.transfers}
          currencyPrefix={t.currencyPrefix}
          isUpdating={updateWarehouse.isPending}
          onSetDefault={(id) => void handleSetDefault(id)}
          onToggleStatus={(id, status) => void handleToggleWarehouse(id, status)}
        />
      )}

      {tab === 'adjustments' && (
        <InventoryExtrasPanels adjustments={adjQuery.data?.adjustments ?? []} productUoms={data.productUoms} currencyPrefix={t.currencyPrefix} />
      )}

      {tab === 'barcodes' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.labels.length === 0 ? (
            <p className="col-span-full rounded-xl border border-zinc-950/10 bg-white py-10 text-center text-xs text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60">
              No active stock lots available for barcode labels.
            </p>
          ) : (
            data.labels.slice(0, 24).map((lbl) => (
              <div key={lbl.lotId} className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-3.5 font-mono-num text-xs dark:border-white/20 dark:bg-zinc-900/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-zinc-950 dark:text-white">{lbl.productCode}</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatCurrency(lbl.salePrice, t.currencyPrefix)}</span>
                </div>
                <p className="mt-1 truncate font-sans text-xs font-medium text-zinc-800 dark:text-zinc-200">{lbl.productName}</p>
                <p className="mt-1 text-[11px] text-zinc-500">Batch: {lbl.lotCode} · {lbl.warehouseName} ({lbl.qtyRemaining} units)</p>
              </div>
            ))
          )}
        </div>
      )}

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
