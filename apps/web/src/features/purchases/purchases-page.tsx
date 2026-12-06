import { useState } from 'react';
import { Banknote, FilePlus2 } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { usePurchasesOverview } from './purchases.queries';
import { SupplierBillDrawer } from './supplier-bill-drawer';
import { SupplierPaymentDrawer } from './supplier-payment-drawer';

export function PurchasesPage() {
  const [isBillOpen, setIsBillOpen] = useState(false);
  const [isPayOpen, setIsPayOpen] = useState(false);

  const { t } = useLocale();
  const purchasesQuery = usePurchasesOverview();

  if (purchasesQuery.isPending && !purchasesQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading purchases & payables...</div>;
  }

  if (purchasesQuery.isError || !purchasesQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        Failed to load supplier payables.
      </div>
    );
  }

  const data = purchasesQuery.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Purchases & Supplier Khata"
        subtitle="Supplier bills with Dual-Clock stock lots, 3-way PO tracking, and Cash + WHT payouts"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setIsPayOpen(true)}>
              <Banknote className="size-4" />
              <span>Pay Supplier</span>
            </Button>
            <Button size="sm" onClick={() => setIsBillOpen(true)}>
              <FilePlus2 className="size-4" />
              <span>Record Bill (VI)</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-4">
          <p className="text-xs font-medium text-rose-700 dark:text-rose-300">You&apos;ll Give (Open AP)</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-rose-600 dark:text-rose-400">
            {formatCurrency(data.summary.totalPayables, t.currencyPrefix)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500">Total Paid (VP/VPW)</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">
            {formatCurrency(data.summary.totalPaid, t.currencyPrefix)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500">Open Supplier Bills</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">
            {data.summary.openBills}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500">Open Purchase Orders</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">
            {data.summary.openOrders}
          </p>
        </div>
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-3 text-start">Bill #</th>
              <th className="px-4 py-3 text-start">Supplier</th>
              <th className="px-4 py-3 text-start">Date</th>
              <th className="px-4 py-3 text-end">Total</th>
              <th className="px-4 py-3 text-end">Balance Due</th>
              <th className="px-4 py-3 text-start">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.bills.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-zinc-500">
                  No supplier bills posted yet. Click &quot;Record Bill (VI)&quot; to receive stock with Dual-Clock warranty lots.
                </td>
              </tr>
            ) : (
              data.bills.map((bill) => (
                <tr key={bill.id}>
                  <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {bill.billNumber}
                  </td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{bill.supplierName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{bill.billDate}</td>
                  <td className="px-4 py-3 text-end font-mono-num">
                    {formatCurrency(bill.total, t.currencyPrefix)}
                  </td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                    {formatCurrency(bill.balanceDue, t.currencyPrefix)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge color={bill.status === 'paid' ? 'emerald' : 'amber'}>{bill.status}</Badge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      <SupplierBillDrawer isOpen={isBillOpen} data={data} onClose={() => setIsBillOpen(false)} />
      <SupplierPaymentDrawer isOpen={isPayOpen} data={data} onClose={() => setIsPayOpen(false)} />
    </div>
  );
}
