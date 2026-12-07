import { useState } from 'react';
import { Pencil, Plus, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { AccountFormDrawer, type EditableAccountSeed } from './account-form-drawer';
import { useChartOfAccounts } from './accounts.queries';

const CATEGORY_TABS = [
  { id: 'all', label: 'All' },
  { id: 'asset', label: 'Assets' },
  { id: 'liability', label: 'Liabilities' },
  { id: 'equity', label: 'Equity' },
  { id: 'income', label: 'Income' },
  { id: 'expense', label: 'Expenses' },
] as const;

export function CoaManagerPanel() {
  const { t } = useLocale();
  const coaQuery = useChartOfAccounts();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<EditableAccountSeed | null>(null);

  if (coaQuery.isError) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load Chart of Accounts: {(coaQuery.error as Error).message}</span>
        <Button size="xs" variant="outline" onClick={() => void coaQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  if (coaQuery.isPending || !coaQuery.data) {
    return <div className="py-8 text-center text-sm text-zinc-500">Loading Chart of Accounts...</div>;
  }

  const data = coaQuery.data;
  const q = search.trim().toLowerCase();
  const rows = data.accounts.filter((a) => {
    if (category !== 'all' && a.category !== category) {
      return false;
    }

    if (!q) {
      return true;
    }

    return a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.sectionName.toLowerCase().includes(q);
  });

  function openCreate() {
    setEditing(null);
    setDrawerOpen(true);
  }

  function openEdit(seed: EditableAccountSeed) {
    setEditing(seed);
    setDrawerOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => (
            <Button
              key={tab.id}
              size="xs"
              variant={category === tab.id ? 'dark' : 'outline'}
              onClick={() => setCategory(tab.id)}
            >
              {tab.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-2 size-3.5 text-zinc-400" />
            <input
              type="search"
              aria-label="Search chart of accounts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code or name..."
              className="h-8 w-52 rounded-lg border border-zinc-950/15 bg-white ps-8 pe-3 text-xs text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
            />
          </div>
          <Button size="sm" variant="primary" onClick={openCreate}>
            <Plus className="size-4" />
            <span>New Account</span>
          </Button>
        </div>
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">Code</th>
              <th className="px-4 py-2.5 text-start">Account &amp; Section</th>
              <th className="px-4 py-2.5 text-start">Type / Flags</th>
              <th className="px-4 py-2.5 text-end">Live Balance</th>
              <th className="px-4 py-2.5 text-end">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  No accounts match your filter.
                </td>
              </tr>
            ) : (
              rows.map((acct) => (
                <tr key={acct.id} className={acct.status === 'inactive' ? 'opacity-50' : ''}>
                  <td className="px-4 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {acct.code}
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-zinc-950 dark:text-white">{acct.name}</p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {acct.sectionCode} · {acct.sectionName}
                      {acct.bankName ? ` · ${acct.bankName}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge color="zinc">{acct.category}</Badge>
                      {acct.isBankOrCash && <Badge color="emerald">Bank / Cash</Badge>}
                      {acct.isControlAccount && <Badge color="sky">Control</Badge>}
                      {acct.status === 'inactive' && <Badge color="rose">Inactive</Badge>}
                    </div>
                  </td>
                  <td className={`px-4 py-2.5 text-end font-mono-num font-semibold ${acct.balance < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-950 dark:text-white'}`}>
                    {formatCurrency(acct.balance, t.currencyPrefix)}
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <Button size="xs" variant="outline" onClick={() => openEdit(acct)}>
                      <Pencil className="size-3" />
                      <span>Edit</span>
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      {drawerOpen && (
        <AccountFormDrawer
          isOpen
          sections={data.sections}
          today={data.today}
          editing={editing}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
