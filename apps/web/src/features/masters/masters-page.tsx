import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { MasterCreateDrawer, type MasterEntityTab } from './master-create-drawer';
import { useMastersOverview, useToggleMasterStatusMutation } from './masters.queries';

type ApiEntity = 'customers' | 'suppliers' | 'products' | 'business-units';

interface DirectoryRow {
  id: string;
  entity: ApiEntity;
  code: string;
  name: string;
  details: string;
  status: string;
}

const TABS: Array<{ id: MasterEntityTab; label: string }> = [
  { id: 'customers', label: 'Customers' },
  { id: 'suppliers', label: 'Suppliers' },
  { id: 'products', label: 'Products' },
  { id: 'units', label: 'Divisions' },
];

function normalizeTab(raw: string): MasterEntityTab {
  if (raw === 'suppliers' || raw === 'products' || raw === 'units') {
    return raw;
  }

  return 'customers';
}

export interface MastersPageProps {
  lockedTab?: MasterEntityTab;
}

export function MastersPage({ lockedTab }: MastersPageProps) {
  const [rawTab, setTabParam] = useUrlParam('master', lockedTab ?? 'customers');
  const activeTab = lockedTab ?? normalizeTab(rawTab);
  const [search, setSearch] = useState('');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const { t } = useLocale();
  const mastersQuery = useMastersOverview();
  const toggleStatus = useToggleMasterStatusMutation();

  if (mastersQuery.isPending && !mastersQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading directory...</div>;
  }

  if (mastersQuery.isError || !mastersQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load master directory.
      </div>
    );
  }

  const data = mastersQuery.data;
  const term = search.trim().toLowerCase();
  const unitNameById = new Map(data.businessUnits.map((u) => [u.id, u.name]));
  const bankNameById = new Map(data.bankAccounts.map((b) => [b.id, `${b.code} ${b.name}`]));

  const rowsByTab: Record<MasterEntityTab, DirectoryRow[]> = {
    customers: data.customers.map((c) => ({
      id: c.id,
      entity: 'customers',
      code: c.accountNumber,
      name: c.businessName,
      details: `Limit ${formatCurrency(c.creditLimit, t.currencyPrefix)} · ${c.termDays}d`,
      status: c.status,
    })),
    suppliers: data.suppliers.map((s) => ({
      id: s.id,
      entity: 'suppliers',
      code: s.accountNumber,
      name: s.businessName,
      details: `Shelf warranty ${s.defaultSupplierWarrantyDays ?? 0}d · ${s.termDays}d`,
      status: s.status,
    })),
    products: data.products.map((p) => ({
      id: p.id,
      entity: 'products',
      code: p.code,
      name: p.name,
      details: `${unitNameById.get(p.defaultBusinessUnitId ?? '') ?? 'General'} · Sale ${formatCurrency(p.salePrice, t.currencyPrefix)}`,
      status: p.status,
    })),
    units: data.businessUnits.map((u) => ({
      id: u.id,
      entity: 'business-units',
      code: u.code,
      name: u.name,
      details: `Rank #${u.priorityRank} · ${u.defaultCashAccountId ? (bankNameById.get(u.defaultCashAccountId) ?? 'Cashbox') : 'Shared Till'}`,
      status: u.status,
    })),
  };

  const rows = rowsByTab[activeTab].filter(
    (row) => !term || row.name.toLowerCase().includes(term) || row.code.toLowerCase().includes(term)
  );

  async function handleToggle(row: DirectoryRow) {
    const next = row.status === 'active' ? 'inactive' : 'active';

    try {
      await toggleStatus.mutateAsync({ entity: row.entity, id: row.id, status: next });
      toast.success(`Marked ${next}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title={lockedTab ? (TABS.find((tab) => tab.id === lockedTab)?.label ?? 'Directory') : 'Master Directory'}
        subtitle={
          lockedTab
            ? `Manage active ${lockedTab} with live ledger and stock linkage`
            : 'Customers, suppliers, catalog items, and profit-and-cash business units'
        }
        actions={
          <Button size="sm" onClick={() => setIsDrawerOpen(true)}>
            <Plus className="size-4" />
            <span>Add {TABS.find((tab) => tab.id === activeTab)?.label.slice(0, -1)}</span>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        {!lockedTab && (
          <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
            {TABS.map((tab) => (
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

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <Input
            placeholder="Filter by name or code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            hasLeadingIcon
          />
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
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{row.code}</td>
                <td className="px-4 py-3 font-medium text-zinc-950 dark:text-white">{row.name}</td>
                <td className="px-4 py-3 text-xs text-zinc-500">{row.details}</td>
                <td className="px-4 py-3">
                  <Badge color={row.status === 'active' ? 'emerald' : 'zinc'}>{row.status}</Badge>
                </td>
                <td className="px-4 py-3 text-end">
                  <Button size="xs" variant="outline" onClick={() => void handleToggle(row)}>
                    {row.status === 'active' ? 'Archive' : 'Activate'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableContainer>

      <MasterCreateDrawer isOpen={isDrawerOpen} entity={activeTab} data={data} onClose={() => setIsDrawerOpen(false)} />
    </div>
  );
}
