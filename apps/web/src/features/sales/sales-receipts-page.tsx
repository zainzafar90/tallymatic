import { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { useSalesReceipts } from './sales-register.queries';

export interface SalesReceiptsPageProps {
  onNavigate: (section: AppSection) => void;
}

export function SalesReceiptsPage({ onNavigate }: SalesReceiptsPageProps) {
  const { t } = useLocale();
  const query = useSalesReceipts();
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = query.data?.receipts ?? [];

    if (!q) {
      return list;
    }

    return list.filter(
      (r) =>
        r.voucherNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.reference.toLowerCase().includes(q)
    );
  }, [query.data, search]);

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading customer receipts...</div>;
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Customer Receipts"
        subtitle={`${rows.length} receipt(s) · Total Cash/Bank Collected: ${formatCurrency(query.data?.totalCollected ?? 0, t.currencyPrefix)}`}
        actions={
          <Button size="xs" variant="dark" onClick={() => onNavigate('record-receipt')}>
            <Plus className="size-3.5" /> Record Receipt
          </Button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search voucher #, customer, or reference..." hasLeadingIcon />
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3">Date / Voucher</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Account & Mode</th>
              <th className="px-4 py-3">Invoices Settled</th>
              <th className="px-4 py-3 text-end">Cash</th>
              <th className="px-4 py-3 text-end">WHT</th>
              <th className="px-4 py-3 text-end">Total Settled</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-zinc-500">
                  No customer receipts found.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                  <td className="px-4 py-3">
                    <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{r.voucherNo}</span>
                    <p className="text-[11px] text-zinc-500">{r.receiptDate}</p>
                  </td>
                  <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{r.customerName}</td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {r.bankName} <Badge color="zinc" className="ms-1 text-[10px]">{r.paymentMode}</Badge>
                  </td>
                  <td className="font-mono-num px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {r.allocatedInvoices.join(', ') || 'Unapplied'}
                  </td>
                  <td className="font-mono-num px-4 py-3 text-end font-semibold text-zinc-950 dark:text-white">
                    {formatCurrency(r.cashAmount, t.currencyPrefix)}
                  </td>
                  <td className="font-mono-num px-4 py-3 text-end text-zinc-500">
                    {r.whtAmount > 0 ? formatCurrency(r.whtAmount, '') : '—'}
                  </td>
                  <td className="font-mono-num px-4 py-3 text-end font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(r.totalSettled, t.currencyPrefix)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
