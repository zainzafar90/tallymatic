import { useMemo, useState } from 'react';
import { FileText, Plus, Receipt, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { MasterCreateDrawer } from '../masters/master-create-drawer';
import { useMastersOverview } from '../masters/masters.queries';
import { CustomerStatementModal } from './customer-statement-modal';
import { useSalesRegister } from './sales-register.queries';

export interface SalesCustomersPageProps {
  onNavigate: (section: AppSection) => void;
}

export function SalesCustomersPage({ onNavigate }: SalesCustomersPageProps) {
  const { t } = useLocale();
  const regQuery = useSalesRegister();
  const mastersQuery = useMastersOverview();
  const [search, setSearch] = useState('');
  const [statementId, setStatementId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const customers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = regQuery.data?.customers ?? [];

    if (!q) {
      return list;
    }

    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.accountNumber.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [regQuery.data, search]);

  if (regQuery.isPending && !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading customers...</div>;
  }

  const totalOpen = customers.reduce((a, b) => a + b.openBalance, 0);

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Customers"
        subtitle={`${customers.length} customer(s) · Open Receivables: ${formatCurrency(totalOpen, t.currencyPrefix)}`}
        actions={
          <Button size="xs" variant="dark" onClick={() => setCreateOpen(true)}>
            <Plus className="size-3.5" /> New Customer
          </Button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer name, A/C #, or phone..." hasLeadingIcon />
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3">A/C #</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3 text-end">Credit Limit</th>
              <th className="px-4 py-3 text-end">Open Balance</th>
              <th className="px-4 py-3 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {customers.map((c) => (
              <tr key={c.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                <td className="font-mono-num px-4 py-3 text-zinc-500">{c.accountNumber}</td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setStatementId(c.id)}
                    className="cursor-pointer font-semibold text-zinc-950 hover:text-emerald-700 hover:underline dark:text-white dark:hover:text-emerald-400"
                  >
                    {c.name}
                  </button>
                  <p className="text-[11px] text-zinc-500">Term: {c.termDays} day(s)</p>
                </td>
                <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">{c.phone || '—'}</td>
                <td className="font-mono-num px-4 py-3 text-end text-zinc-600 dark:text-zinc-400">
                  {c.creditLimit > 0 ? formatCurrency(c.creditLimit, t.currencyPrefix) : '—'}
                </td>
                <td className="font-mono-num px-4 py-3 text-end font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatCurrency(c.openBalance, t.currencyPrefix)}
                </td>
                <td className="px-4 py-3 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <Button size="xs" variant="outline" onClick={() => setStatementId(c.id)}>
                      <FileText className="size-3" /> Statement
                    </Button>
                    <Button size="xs" variant="outline" onClick={() => onNavigate('record-receipt')}>
                      <Receipt className="size-3" /> Receipt
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CustomerStatementModal customerId={statementId} onClose={() => setStatementId(null)} />
      {mastersQuery.data ? (
        <MasterCreateDrawer
          isOpen={createOpen}
          entity="customers"
          data={mastersQuery.data}
          onClose={() => setCreateOpen(false)}
        />
      ) : null}
    </div>
  );
}
