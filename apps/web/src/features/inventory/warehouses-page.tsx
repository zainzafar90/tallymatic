import { useEffect, useState } from 'react';
import { ArrowRightLeft, Boxes, PackagePlus, Printer, SlidersHorizontal, Warehouse } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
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
import { apiErrorMessage } from '../../app/api-error-message';

export type WarehousesViewTab = 'warehouses' | 'adjustments' | 'barcodes';

export interface WarehousesPageProps {
  initialTab?: WarehousesViewTab;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const VIEW_TITLES: Record<WarehousesViewTab, ParseKeys<'inventory'>> = {
  warehouses: 'warehouses.titles.warehouses',
  adjustments: 'warehouses.titles.adjustments',
  barcodes: 'warehouses.titles.barcodes',
};
const PRIMARY_LABELS: Record<WarehousesViewTab, ParseKeys<'inventory'>> = {
  warehouses: 'warehouses.primary.warehouses',
  adjustments: 'warehouses.primary.adjustments',
  barcodes: 'warehouses.primary.barcodes',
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
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('inventory');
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
    return <div className="py-10 text-center text-sm text-zinc-500">{t('warehouses.loading')}</div>;
  }

  if (query.isError || !query.data) {
    return <QueryErrorState title={t('warehouses.loadFailed')} error={query.error} onRetry={() => void query.refetch()} />;
  }

  const data = query.data;

  async function handleSetDefault(id: string) {
    try {
      await updateWarehouse.mutateAsync({ id, payload: { isDefault: true } });
      toast.success(t('warehouses.toast.defaultUpdated'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleToggleWarehouse(id: string, status: string) {
    const next = status === 'active' ? 'inactive' : 'active';

    try {
      await updateWarehouse.mutateAsync({ id, payload: { status: next } });
      toast.success(next === 'active' ? t('warehouses.toast.markedActive') : t('warehouses.toast.markedInactive'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{t(VIEW_TITLES[tab])}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {t('warehouses.summary', {
              locations: t('warehouses.locationCount', { count: data.warehouses.length }),
              adjustments: t('warehouses.adjustmentCount', { count: adjQuery.data?.adjustments.length ?? 0 }),
              labels: t('warehouses.labelCount', { count: data.labels.length }),
            })}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label={t('warehouses.more')}
            items={[
              { label: t('warehouses.menu.stockAdjustment'), icon: <SlidersHorizontal className="size-3.5 text-zinc-400" />, onClick: () => setExtraKind('adjustment') },
              { label: t('warehouses.menu.transferStock'), icon: <ArrowRightLeft className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('transfer') },
              { label: t('warehouses.menu.newWarehouse'), icon: <Warehouse className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('warehouse') },
              { label: t('warehouses.menu.packSize'), icon: <Boxes className="size-3.5 text-zinc-400" />, onClick: () => setExtraKind('product_uom') },
              { label: t('warehouses.menu.addUom'), icon: <PackagePlus className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('uom') },
            ]}
          />
          <Button size="sm" variant="primary" onClick={handlePrimaryAction} disabled={tab === 'barcodes' && data.labels.length === 0}>
            {tab === 'barcodes' ? <Printer className="size-3.5" /> : <SlidersHorizontal className="size-3.5" />}
            <span>{t(PRIMARY_LABELS[tab])}</span>
          </Button>
        </div>
      </div>

      {tab === 'warehouses' && (
        <WarehousesLocationsPanel
          warehouses={data.warehouses}
          transfers={data.transfers}
          currencyPrefix={currencyPrefix}
          isUpdating={updateWarehouse.isPending}
          onSetDefault={(id) => void handleSetDefault(id)}
          onToggleStatus={(id, status) => void handleToggleWarehouse(id, status)}
        />
      )}

      {tab === 'adjustments' && (
        <InventoryExtrasPanels adjustments={adjQuery.data?.adjustments ?? []} productUoms={data.productUoms} currencyPrefix={currencyPrefix} />
      )}

      {tab === 'barcodes' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.labels.length === 0 ? (
            <p className="col-span-full rounded-xl border border-zinc-950/10 bg-white py-10 text-center text-xs text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60">
              {t('warehouses.barcodes.empty')}
            </p>
          ) : (
            data.labels.slice(0, 24).map((lbl) => (
              <div key={lbl.lotId} className="rounded-xl border border-dashed border-zinc-950/20 bg-white p-3.5 font-mono-num text-xs dark:border-white/20 dark:bg-zinc-900/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-zinc-950 dark:text-white">{lbl.productCode}</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatDisplayCurrency(lbl.salePrice, currencyPrefix)}</span>
                </div>
                <p className="mt-1 truncate font-sans text-xs font-medium text-zinc-800 dark:text-zinc-200">{lbl.productName}</p>
                <p className="mt-1 text-[11px] text-zinc-500">{t('warehouses.barcodes.batch', { lot: lbl.lotCode, warehouse: lbl.warehouseName, count: lbl.qtyRemaining })}</p>
              </div>
            ))
          )}
        </div>
      )}

      <WarehouseActionDrawer kind={drawerKind} data={data} onClose={() => setDrawerKind(null)} />
      {extraKind && <StockAdjustmentDrawer key={extraKind} kind={extraKind} data={data} onClose={() => setExtraKind(null)} />}
      <VoucherPdfModal
        isOpen={labelsPdfOpen}
        title={t('warehouses.barcodes.pdfTitle')}
        basePdfUrl="/api/inventory/labels/pdf"
        filename="shelf-labels"
        supportsThermal={false}
        onClose={() => setLabelsPdfOpen(false)}
      />
    </div>
  );
}
