import { useEffect, useState } from 'react';
import { Barcode, Plus, Tag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, StockFilterValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDirectoryFilters, useDirectoryPagePending } from './directory-filters';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useSmartSettings } from '../settings/smart-settings.queries';
import type { MasterEntityTab } from './master-create-drawer';
import {
  buildDirectoryRows, findDirectoryRecord, MASTER_TABS, STOCK_FILTER_OPTIONS, normalizeMasterTab,
  type DirectoryRow,
} from './masters-directory-rows';
import { MastersDirectoryTable } from './masters-directory-table';
import { MastersDrawers } from './masters-drawers';
import { MastersFilterBar } from './masters-filter-bar';
import { useMastersOverview, useToggleMasterStatusMutation } from './masters.queries';
import type { EditableMasterRecord } from './masters.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface MastersPageProps {
  lockedTab?: MasterEntityTab;
  initialStockFilter?: StockFilterValue;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
  onBarcodeLabels?: () => void;
}

export function MastersPage({
  lockedTab,
  initialStockFilter,
  initialAction,
  actionSeq,
  onConsumeAction,
  onBarcodeLabels,
}: MastersPageProps) {
  const [rawTab, setTabParam] = useUrlParam('master', lockedTab ?? 'customers');
  const activeTab = lockedTab ?? normalizeMasterTab(rawTab);
  const isProducts = activeTab === 'products';
  const filters = useDirectoryFilters(isProducts ? 'products' : 'masters');
  const { list, status: statusFilter, sort } = filters;
  const [rawStock, setStockFilter] = useUrlParam('stockFilter', 'all');
  const stockFilter = STOCK_FILTER_OPTIONS.find((opt) => opt.id === rawStock)?.id ?? initialStockFilter ?? 'all';
  const [categoryId, setCategoryId] = useUrlParam('categoryId', '');
  const [businessUnitId, setBusinessUnitId] = useUrlParam('businessUnitId', '');
  const [showCategories, setShowCategories] = useState(false);
  const [transferProductId, setTransferProductId] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<EditableMasterRecord | undefined>(undefined);

  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['masters', 'common']);
  const smartQuery = useSmartSettings();
  const showDivisions = smartQuery.data?.modules.divisions ?? true;
  const mastersQuery = useMastersOverview({
    ...filters.params,
    stockFilter: isProducts ? stockFilter : undefined,
    categoryId: isProducts && categoryId ? categoryId : undefined,
    businessUnitId: isProducts && businessUnitId && showDivisions ? businessUnitId : undefined,
    entity: activeTab !== 'units' ? activeTab : undefined,
  });
  const toggleStatus = useToggleMasterStatusMutation();
  const total = activeTab !== 'units' ? mastersQuery.data?.totals?.[activeTab] : undefined;
  const pending = useDirectoryPagePending(list, total, mastersQuery.isPlaceholderData);

  useEffect(() => {
    if (initialAction === 'new') {
      setEditRecord(undefined);
      setIsDrawerOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (mastersQuery.isPending && !mastersQuery.data) {
    return <PageSkeleton variant="table" label={t('masters:page.loading')} />;
  }

  if (mastersQuery.isError || !mastersQuery.data) {
    return (
      <QueryErrorState
        title={t('masters:page.loadFailed')}
        error={mastersQuery.error}
        onRetry={() => void mastersQuery.refetch()}
      />
    );
  }

  const data = mastersQuery.data;
  const visibleTabs = MASTER_TABS.filter((tab) => tab.id !== 'units' || showDivisions);
  const rows = buildDirectoryRows({
    data, activeTab, stockFilter: 'all', statusFilter, search: activeTab === 'units' ? list.search : '', currencyPrefix, t,
  });
  const tabTotal = activeTab === 'units' ? rows.length : (data.totals?.[activeTab] ?? rows.length);
  const activeCategoryCount = (data.categories ?? []).filter((c) => c.status === 'active').length;

  async function handleToggle(row: DirectoryRow) {
    const next = row.status === 'active' ? 'inactive' : 'active';

    try {
      await toggleStatus.mutateAsync({ entity: row.entity, id: row.id, status: next });
      toast.success(t('masters:page.marked', { status: t(`common:status.${next}`) }));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  function handleOpenNew() {
    setEditRecord(undefined);
    setIsDrawerOpen(true);
  }

  function handleOpenEdit(row: DirectoryRow) {
    setEditRecord(findDirectoryRecord(data, row));
    setIsDrawerOpen(true);
  }

  function handleTabChange(nextTab: MasterEntityTab) {
    setTabParam(nextTab);
    filters.clearSort();
    filters.ranges.clear();
    setBusinessUnitId('');
    setCategoryId('');
    setStockFilter('all');
  }

  function updateFilter(set: (value: string) => void) {
    return (value: string) => {
      set(value);
      filters.resetPage();
    };
  }

  const title = lockedTab ? t(`masters:tabs.${lockedTab}`) : t('masters:directory');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{title}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{t('masters:page.recordCount', { count: tabTotal })}</p>
        </div>

        <div className="flex items-center gap-2">
          {isProducts && onBarcodeLabels && (
            <Button size="sm" variant="outline" onClick={onBarcodeLabels}>
              <Barcode className="size-3.5" /> {t('masters:page.barcodeLabels')}
            </Button>
          )}
          {isProducts && (
            <Button size="sm" variant={showCategories ? 'dark' : 'outline'} onClick={() => setShowCategories((v) => !v)}>
              <Tag className="size-3.5" /> {t('masters:page.categoriesButton', { count: activeCategoryCount })}
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={handleOpenNew}>
            <Plus className="size-4" />
            <span>{t(`masters:addButton.${activeTab}`)}</span>
          </Button>
        </div>
      </div>

      <MastersFilterBar
        showTabs={!lockedTab} visibleTabs={visibleTabs} activeTab={activeTab} isProducts={isProducts}
        statusFilter={statusFilter} stockFilter={stockFilter} categoryId={categoryId}
        categories={data.categories ?? []} search={list.search}
        businessUnits={showDivisions ? data.businessUnits : []} businessUnitId={businessUnitId}
        onUnitChange={updateFilter(setBusinessUnitId)}
        onTabChange={handleTabChange} onStatusFilterChange={filters.updateStatus}
        onStockFilterChange={updateFilter(setStockFilter)} onCategoryChange={updateFilter(setCategoryId)} onSearchChange={list.setSearch}
      />

      {filters.ranges.controls}

      <MastersDirectoryTable
        rows={pending ? [] : rows} pending={pending} isProducts={isProducts} sortable={activeTab !== 'units'}
        sortBy={sort.activeSortBy} sortDir={sort.activeSortDir} onSort={sort.onSort} currencyPrefix={currencyPrefix}
        onEdit={handleOpenEdit} onTransfer={(row) => setTransferProductId(row.id)}
        onToggleStatus={(row) => void handleToggle(row)}
      />

      {activeTab !== 'units' && <PaginationBar page={list.page} pageSize={list.pageSize} total={tabTotal} onPageChange={list.setPage} />}

      <MastersDrawers
        activeTab={activeTab} isProducts={isProducts} data={data} showCategories={showCategories}
        transferProductId={transferProductId} isDrawerOpen={isDrawerOpen} editRecord={editRecord}
        actionSeq={actionSeq} onCloseCategories={() => setShowCategories(false)}
        onFilterByCategory={(id) => {
          updateFilter(setCategoryId)(id);
          setShowCategories(false);
        }}
        onCategoryArchived={(id) => {
          if (categoryId === id) {
            updateFilter(setCategoryId)('');
          }
        }}
        onCloseTransfer={() => setTransferProductId(null)} onCloseDrawer={() => setIsDrawerOpen(false)}
      />
    </div>
  );
}
