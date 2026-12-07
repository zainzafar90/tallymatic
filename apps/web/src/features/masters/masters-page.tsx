import { useEffect, useState } from 'react';
import { Pencil, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, StockFilterValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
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

export function MastersPage({ lockedTab, initialStockFilter, initialAction, actionSeq, onConsumeAction }: MastersPageProps) {
  const [rawTab, setTabParam] = useUrlParam('master', lockedTab ?? 'customers');
  const activeTab = lockedTab ?? normalizeMasterTab(rawTab);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [stockFilter, setStockFilter] = useState<StockFilterValue>(initialStockFilter ?? 'all');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<EditableMasterRecord | undefined>(undefined);

  const { t } = useLocale();
  const debouncedSearch = useDebouncedValue(search, 180);
  const effectiveLimit = activeTab === 'products' && stockFilter !== 'all' ? 200 : PAGE_SIZE;
  const mastersQuery = useMastersOverview({ limit: effectiveLimit, offset: page * effectiveLimit, q: debouncedSearch });
  const toggleStatus = useToggleMasterStatusMutation();

  useEffect(() => {
    setStockFilter(initialStockFilter ?? 'all');
    setPage(0);
  }, [initialStockFilter, actionSeq]);

  useEffect(() => {
    setPage(0);
  }, [activeTab, debouncedSearch]);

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
    return <QueryErrorState title="Failed to load master directory" error={mastersQuery.error} onRetry={() => void mastersQuery.refetch()} />;
  }

  const data = mastersQuery.data;
  const rows = buildDirectoryRows({
    data, activeTab, stockFilter, search: activeTab === 'units' ? search : '', currencyPrefix: t.currencyPrefix,
  });
  const tabTotal = activeTab === 'units' ? data.businessUnits.length : (data.totals?.[activeTab] ?? rows.length);

  async function handleToggle(row: DirectoryRow) {
    const next = row.status === 'active' ? 'inactive' : 'active';

    try {
      await toggleStatus.mutateAsync({ entity: row.entity, id: row.id, status: next });
      toast.success(`Marked ${next}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  function openNewDrawer() {
    setEditRecord(undefined);
    setIsDrawerOpen(true);
  }

  function openEditDrawer(row: DirectoryRow) {
    setEditRecord(findDirectoryRecord(data, row));
    setIsDrawerOpen(true);
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title={lockedTab ? (MASTER_TABS.find((tab) => tab.id === lockedTab)?.label ?? 'Directory') : 'Master Directory'}
        subtitle={
          lockedTab
            ? `Manage active ${lockedTab} with live ledger and stock linkage`
            : 'Customers, suppliers, catalog items, and profit-and-cash business units'
        }
        actions={
          <Button size="sm" variant="primary" onClick={openNewDrawer}>
            <Plus className="size-4" />
            <span>Add {MASTER_TABS.find((tab) => tab.id === activeTab)?.label.slice(0, -1)}</span>
          </Button>
        }
      />

      {activeTab === 'products' && <CategoriesStrip categories={data.categories ?? []} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {!lockedTab && (
          <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
            {MASTER_TABS.map((tab) => (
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

        {activeTab === 'products' && (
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

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-3 text-start">Code</th>
              <th className="px-4 py-3 text-start">Name</th>
              <th className="px-4 py-3 text-start">Details</th>
              <th className="px-4 py-3 text-start">Status</th>
              <th className="px-4 py-3 text-end">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-xs text-zinc-500">No matching records found.</td></tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{row.code}</td>
                  <td className="px-4 py-3 font-medium text-zinc-950 dark:text-white">{row.name}</td>
                  <td className="px-4 py-3 text-xs text-zinc-500">{row.details}</td>
                  <td className="px-4 py-3"><StatusBadge status={row.status} /></td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      <Button size="xs" variant="outline" onClick={() => openEditDrawer(row)}>
                        <Pencil className="size-3" /> Edit
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => void handleToggle(row)}>
                        {row.status === 'active' ? 'Archive' : 'Activate'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      {activeTab !== 'units' && (
        <PaginationBar page={page} pageSize={effectiveLimit} total={tabTotal} onPageChange={setPage} />
      )}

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
