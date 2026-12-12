import { useEffect, useState } from 'react';
import { ArrowRightLeft, Boxes, PackagePlus, Printer, SlidersHorizontal, Warehouse } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ParseKeys } from 'i18next';
import { useUrlParam } from '../../app/url-state';
import { StockHistoryPanel } from './stock-history-panel';
import { ShopifyStockDialog } from './shopify-stock-dialog';
import { useShopifyStockAccess } from './use-shopify-stock-access';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { BarcodeTemplatePicker } from './barcode-template-picker';
import { BarcodeLabelsPanel } from './barcode-labels-panel';
import { InventoryExtrasPanels } from './inventory-extras-panels';
import { StockAdjustmentDrawer, type InventoryExtraDrawerKind } from './stock-adjustment-drawer';
import { StockTransferDrawer } from './stock-transfer-drawer';
import { WarehouseActionDrawer, type WarehouseDrawerKind } from './warehouse-action-drawer';
import { WarehousesLocationsPanel } from './warehouses-locations-panel';
import { useLabelsPage, useStockAdjustments, useWarehouseMutations, useWarehousesOverview } from './warehouses.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type WarehousesViewTab = 'warehouses' | 'adjustments' | 'barcodes';

export interface WarehousesPageProps {
  initialTab?: WarehousesViewTab;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const COUNT_ONLY = { limit: 1, offset: 0 };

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
  const [history, setHistory] = useUrlParam('stockHistory', '');
  const [comparison, setComparison] = useUrlParam('shopifyStock', '');
  const canCompare = useShopifyStockAccess();
  const [tab, setTab] = useState<WarehousesViewTab>(initialTab);
  const [isTransferOpen, setTransferOpen] = useState(false);
  const [drawerKind, setDrawerKind] = useState<WarehouseDrawerKind | null>(null);
  const [extraKind, setExtraKind] = useState<InventoryExtraDrawerKind | null>(null);
  const [barcodeTemplate, setBarcodeTemplate] = useUrlParam('barcodeTemplate', '');
  const settings = useSmartSettings(tab === 'barcodes');
  const session = useSessionQuery().data;
  const templates = settings.data?.preferences.barcodeTemplates ?? [];
  const canEdit = hasSessionPermission(session, 'org_profile', 'modify') && hasSessionPermission(session, 'barcode_labels', 'view');
  const canPrint = hasSessionPermission(session, 'barcode_labels', 'print') && (!barcodeTemplate || templates.some(row => row.id === barcodeTemplate));
  const [labelsPdfOpen, setLabelsPdfOpen] = useState(false);
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('inventory');
  const query = useWarehousesOverview();
  const adjCount = useStockAdjustments(COUNT_ONLY);
  const labelCount = useLabelsPage(COUNT_ONLY);
  const labelTotal = labelCount.data?.totalLabels ?? 0;
  const { updateWarehouse } = useWarehouseMutations();

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, actionSeq]);

  useEffect(() => {
    if (initialAction === 'new') {
      setTransferOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('warehouses.loading')} />;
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
      setTransferOpen(true);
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
              adjustments: t('warehouses.adjustmentCount', { count: adjCount.data?.totalAdjustments ?? 0 }),
              labels: t('warehouses.labelCount', { count: labelTotal }),
            })}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label={t('warehouses.more')}
            items={[
              { label: t('warehouses.menu.stockAdjustment'), icon: <SlidersHorizontal className="size-3.5 text-zinc-400" />, onClick: () => setExtraKind('adjustment') },
              { label: t('warehouses.menu.transferStock'), icon: <ArrowRightLeft className="size-3.5 text-zinc-400" />, onClick: () => setTransferOpen(true) },
              { label: t('warehouses.menu.newWarehouse'), icon: <Warehouse className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('warehouse') },
              { label: t('warehouses.menu.packSize'), icon: <Boxes className="size-3.5 text-zinc-400" />, onClick: () => setExtraKind('product_uom') },
              { label: t('warehouses.menu.addUom'), icon: <PackagePlus className="size-3.5 text-zinc-400" />, onClick: () => setDrawerKind('uom') },
            ]}
          />
          <Button size="sm" variant="primary" onClick={handlePrimaryAction} disabled={tab === 'barcodes' && (!canPrint || labelTotal === 0)}>
            {tab === 'barcodes' ? <Printer className="size-3.5" /> : <SlidersHorizontal className="size-3.5" />}
            <span>{t(PRIMARY_LABELS[tab])}</span>
          </Button>
        </div>
      </div>

      {tab === 'warehouses' && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" aria-expanded={history === '1'} onClick={() => setHistory(history === '1' ? '' : '1')}>
            {t('history.title')}
          </Button>
          {canCompare && (
            <Button size="sm" aria-haspopup="dialog" onClick={() => setComparison('1')}>{t('shopify.title')}</Button>
          )}
        </div>
      )}
      {tab === 'warehouses' && canCompare && comparison === '1' && (
        <ShopifyStockDialog warehouses={data.warehouses} onClose={() => setComparison('')} />
      )}
      {tab === 'warehouses' && history === '1' && <StockHistoryPanel warehouses={data.warehouses} />}
      {tab === 'warehouses' && (
        <WarehousesLocationsPanel
          currencyPrefix={currencyPrefix}
          isUpdating={updateWarehouse.isPending}
          onSetDefault={(id) => void handleSetDefault(id)}
          onToggleStatus={(id, status) => void handleToggleWarehouse(id, status)}
        />
      )}

      {tab === 'adjustments' && (
        <InventoryExtrasPanels productUoms={data.productUoms} currencyPrefix={currencyPrefix} />
      )}

      {tab === 'barcodes' && settings.data && (
        <BarcodeTemplatePicker templates={templates} selected={barcodeTemplate} onSelect={setBarcodeTemplate}
          canEdit={canEdit && Boolean(settings.data) && !settings.isPlaceholderData} />
      )}
      {tab === 'barcodes' && settings.isError && (
        <QueryErrorState title={t('barcodeTemplate.loadFailed')} error={settings.error} onRetry={() => void settings.refetch()} />
      )}
      {tab === 'barcodes' && <BarcodeLabelsPanel currencyPrefix={currencyPrefix} />}

      {isTransferOpen && <StockTransferDrawer isOpen onClose={() => setTransferOpen(false)} />}
      <WarehouseActionDrawer kind={drawerKind} onClose={() => setDrawerKind(null)} />
      {extraKind && <StockAdjustmentDrawer key={extraKind} kind={extraKind} data={data} onClose={() => setExtraKind(null)} />}
      <VoucherPdfModal
        isOpen={labelsPdfOpen}
        title={t('warehouses.barcodes.pdfTitle')}
        basePdfUrl={'/api/inventory/labels/pdf' + (barcodeTemplate ? '?barcodeTemplate=' + encodeURIComponent(barcodeTemplate) : '')}
        filename="shelf-labels"
        supportsThermal={false}
        onClose={() => setLabelsPdfOpen(false)}
      />
    </div>
  );
}
