import { useEffect, useState } from 'react';
import { Barcode, Plus, Tag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, StockFilterValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { nextSortState, type SortDir } from '../../components/ui/sortable-header';
import { useSmartSettings } from '../settings/smart-settings.queries';
import type { MasterEntityTab } from './master-create-drawer';
import {
  buildDirectoryRows, findDirectoryRecord, MASTER_TABS, normalizeMasterStatus, normalizeMasterTab,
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

const PAGE_SIZE = 50;

export function MastersPage({
  lockedTab,
  initialStockFilter,
  initialAction,
  actionSeq,
  onConsumeAction,
  onBarcodeLabels,
}: MastersPageProps) {
  const [rawTab, setTabParam] = useUrlParam('master', lockedTab ?? 'customers');
  const [rawStatus, setStatusParam] = useUrlParam('status', 'active');
  const [sortBy, setSortByParam] = useUrlParam('sortBy', '');
  const [rawSortDir, setSortDirParam] = useUrlParam('sortDir', 'asc');
  const sortDir: SortDir = rawSortDir === 'desc' ? 'desc' : 'asc';
  const activeTab = lockedTab ?? normalizeMasterTab(rawTab);
  const statusFilter = normalizeMasterStatus(rawStatus);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [stockFilter, setStockFilter] = useState<StockFilterValue>(initialStockFilter ?? 'all');
  const [categoryId, setCategoryId] = useState('');
  const [showCategories, setShowCategories] = useState(false);
  const [transferProductId, setTransferProductId] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<EditableMasterRecord | undefined>(undefined);

  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['masters', 'common']);
  const smartQuery = useSmartSettings();
  const showDivisions = smartQuery.data?.modules.divisions ?? true;
  const debouncedSearch = useDebouncedValue(search, 180);
  const mastersQuery = useMastersOverview({
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    q: debouncedSearch,
    status: statusFilter,
    stockFilter: activeTab === 'products' ? stockFilter : undefined,
    categoryId: activeTab === 'products' && categoryId ? categoryId : undefined,
    entity: activeTab !== 'units' ? activeTab : undefined,
    sortBy: activeTab !== 'units' && sortBy ? sortBy : undefined,
    sortDir: activeTab !== 'units' && sortBy ? sortDir : undefined,
  });
  const toggleStatus = useToggleMasterStatusMutation();

  useEffect(() => {
    setStockFilter(initialStockFilter ?? 'all');
    setPage(0);
  }, [initialStockFilter, actionSeq]);

  useEffect(() => {
    setPage(0);
  }, [activeTab, debouncedSearch, statusFilter, stockFilter, categoryId, sortBy, sortDir]);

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
    data, activeTab, stockFilter: 'all', statusFilter, search: activeTab === 'units' ? search : '', currencyPrefix, t,
  });
  const tabTotal = activeTab === 'units' ? rows.length : (data.totals?.[activeTab] ?? rows.length);
  const isProducts = activeTab === 'products';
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

  function handleSort(key: string) {
    const next = nextSortState(sortBy, sortDir, key, key === 'salePrice' || key === 'stockOnHand' ? 'desc' : 'asc');

    setSortByParam(next.sortBy);
    setSortDirParam(next.sortDir);
  }

  function handleTabChange(nextTab: MasterEntityTab) {
    setTabParam(nextTab);
    setSortByParam('');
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
        categories={data.categories ?? []} search={search}
        onTabChange={handleTabChange} onStatusFilterChange={setStatusParam}
        onStockFilterChange={setStockFilter} onCategoryChange={setCategoryId} onSearchChange={setSearch}
      />

      <MastersDirectoryTable
        rows={rows} isProducts={isProducts} sortable={activeTab !== 'units'}
        sortBy={sortBy} sortDir={sortDir} onSort={handleSort} currencyPrefix={currencyPrefix}
        onEdit={handleOpenEdit} onTransfer={(row) => setTransferProductId(row.id)}
        onToggleStatus={(row) => void handleToggle(row)}
      />

      {activeTab !== 'units' && <PaginationBar page={page} pageSize={PAGE_SIZE} total={tabTotal} onPageChange={setPage} />}

      <MastersDrawers
        activeTab={activeTab} isProducts={isProducts} data={data} showCategories={showCategories}
        transferProductId={transferProductId} isDrawerOpen={isDrawerOpen} editRecord={editRecord}
        actionSeq={actionSeq} onCloseCategories={() => setShowCategories(false)}
        onFilterByCategory={(id) => {
          setCategoryId(id);
          setShowCategories(false);
        }}
        onCategoryArchived={(id) => setCategoryId((curr) => (curr === id ? '' : curr))}
        onCloseTransfer={() => setTransferProductId(null)} onCloseDrawer={() => setIsDrawerOpen(false)}
      />
    </div>
  );
}
