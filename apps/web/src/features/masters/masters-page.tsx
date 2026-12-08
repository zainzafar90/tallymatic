import { useEffect, useState } from 'react';
import { Plus, Search, Tag } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, StockFilterValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { CategoriesStrip } from './categories-strip';
import { MasterCreateDrawer, type MasterEntityTab } from './master-create-drawer';
import {
  buildDirectoryRows,
  findDirectoryRecord,
  MASTER_TABS,
  normalizeMasterTab,
  STOCK_FILTER_OPTIONS,
  type DirectoryRow,
} from './masters-directory-rows';
import { MastersDirectoryTable } from './masters-directory-table';
import { useMastersOverview, useToggleMasterStatusMutation } from './masters.queries';
import type { EditableMasterRecord } from './masters.types';

export interface MastersPageProps {
  lockedTab?: MasterEntityTab;
  initialStockFilter?: StockFilterValue;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;

export function MastersPage({
  lockedTab,
  initialStockFilter,
  initialAction,
  actionSeq,
  onConsumeAction,
}: MastersPageProps) {
  const [rawTab, setTabParam] = useUrlParam('master', lockedTab ?? 'customers');
  const activeTab = lockedTab ?? normalizeMasterTab(rawTab);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [stockFilter, setStockFilter] = useState<StockFilterValue>(initialStockFilter ?? 'all');
  const [showCategories, setShowCategories] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<EditableMasterRecord | undefined>(undefined);

  const { t } = useLocale();
  const smartQuery = useSmartSettings();
  const showDivisions = smartQuery.data?.modules.divisions ?? true;
  const debouncedSearch = useDebouncedValue(search, 180);
  const mastersQuery = useMastersOverview({
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    q: debouncedSearch,
    stockFilter: activeTab === 'products' ? stockFilter : undefined,
  });
  const toggleStatus = useToggleMasterStatusMutation();

  useEffect(() => {
    setStockFilter(initialStockFilter ?? 'all');
    setPage(0);
  }, [initialStockFilter, actionSeq]);

  useEffect(() => {
    setPage(0);
  }, [activeTab, debouncedSearch, stockFilter]);

  useEffect(() => {
    if (initialAction === 'new') {
      setEditRecord(undefined);
      setIsDrawerOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (mastersQuery.isPending && !mastersQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading directory...</div>;
  }

  if (mastersQuery.isError || !mastersQuery.data) {
    return (
      <QueryErrorState
        title="Failed to load master directory"
        error={mastersQuery.error}
        onRetry={() => void mastersQuery.refetch()}
      />
    );
  }

  const data = mastersQuery.data;
  const visibleTabs = MASTER_TABS.filter((tab) => tab.id !== 'units' || showDivisions);
  const rows = buildDirectoryRows({
    data,
    activeTab,
    stockFilter: 'all',
    search: activeTab === 'units' ? search : '',
    currencyPrefix: t.currencyPrefix,
  });
  const tabTotal = activeTab === 'units' ? data.businessUnits.length : (data.totals?.[activeTab] ?? rows.length);
  const isProducts = activeTab === 'products';

  async function handleToggle(row: DirectoryRow) {
    const next = row.status === 'active' ? 'inactive' : 'active';

    try {
      await toggleStatus.mutateAsync({ entity: row.entity, id: row.id, status: next });
      toast.success(`Marked ${next}`);
    } catch (error) {
      toast.error((error as Error).message);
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

  const title = lockedTab ? (MASTER_TABS.find((tab) => tab.id === lockedTab)?.label ?? 'Directory') : 'Directory';
  const singular = (MASTER_TABS.find((tab) => tab.id === activeTab)?.label ?? 'Items').slice(0, -1);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{title}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{tabTotal} record(s)</p>
        </div>

        <div className="flex items-center gap-2">
          {isProducts && (
            <Button size="sm" variant={showCategories ? 'dark' : 'outline'} onClick={() => setShowCategories((v) => !v)}>
              <Tag className="size-3.5" /> Categories ({data.categories?.length ?? 0})
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={handleOpenNew}>
            <Plus className="size-4" />
            <span>Add {singular}</span>
          </Button>
        </div>
      </div>

      {isProducts && showCategories && <CategoriesStrip categories={data.categories ?? []} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {!lockedTab && (
          <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTabParam(tab.id)}
                className={
                  activeTab === tab.id
                    ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
                    : 'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
                }
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {isProducts && (
          <div className="flex flex-wrap items-center gap-1">
            {STOCK_FILTER_OPTIONS.map((sf) => (
              <Button key={sf.id} size="xs" variant={stockFilter === sf.id ? 'dark' : 'outline'} onClick={() => setStockFilter(sf.id)}>
                {sf.label}
              </Button>
            ))}
          </div>
        )}

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <Input placeholder="Filter by name or code..." value={search} onChange={(e) => setSearch(e.target.value)} hasLeadingIcon />
        </div>
      </div>

      <MastersDirectoryTable
        rows={rows}
        isProducts={isProducts}
        currencyPrefix={t.currencyPrefix}
        onEdit={handleOpenEdit}
        onToggleStatus={(row) => void handleToggle(row)}
      />

      {activeTab !== 'units' && <PaginationBar page={page} pageSize={PAGE_SIZE} total={tabTotal} onPageChange={setPage} />}

      {isDrawerOpen && (
        <MasterCreateDrawer
          key={`${activeTab}-${editRecord?.id ?? 'new'}-${actionSeq ?? 0}`}
          isOpen
          entity={activeTab}
          editRecord={editRecord}
          data={data}
          onClose={() => setIsDrawerOpen(false)}
        />
      )}
    </div>
  );
}
