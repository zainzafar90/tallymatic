import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import type { KhataOverviewResponse } from '../khata/khata.types';

export interface ReceiptAllocationsTableProps {
  customer: KhataOverviewResponse['customers'][number] | undefined;
  openInvoices: Array<{ id: string; invoiceNumber: string; dueDate: string; balanceDue: number }>;
  allocations: Record<string, string>;
  totalReceipt: number;
  cashAmount: number;
  whtAmount: number;
  currencyPrefix: string;
  onChangeAllocation: (invoiceId: string, val: string) => void;
  onPayFullInvoice: (invoiceId: string, balanceDue: number) => void;
}

export function ReceiptAllocationsTable({
  customer,
  openInvoices,
  allocations,
  totalReceipt,
  cashAmount,
  whtAmount,
  currencyPrefix,
  onChangeAllocation,
  onPayFullInvoice,
}: ReceiptAllocationsTableProps) {
  const totalOpen = customer?.openReceivable ?? 0;
  const allocatedSum = openInvoices.reduce((sum, inv) => sum + Math.max(0, Number(allocations[inv.id]) || 0), 0);
  const advanceSurplus = Math.max(0, totalReceipt - allocatedSum);

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
            Outstanding Invoices ({openInvoices.length})
          </h3>
          {customer && customer.openByUnit.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {customer.openByUnit.map((u) => (
                <Badge key={u.unitId} color="zinc" className="font-mono-num text-[11px]">
                  {u.unitName}: {formatCurrency(u.remaining, currencyPrefix)}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <Money amount={totalOpen} prefix={currencyPrefix} mode="party" className="text-sm" />
      </div>

      {openInvoices.length === 0 ? (
        <p className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
          No open invoices — posting this receipt will save the payment as customer advance credit.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 text-[11px] uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 text-start">Invoice #</th>
                <th className="px-3 py-2 text-start">Due Date</th>
                <th className="px-3 py-2 text-end">Balance Due</th>
                <th className="px-3 py-2 text-end">Apply Amount</th>
                <th className="px-3 py-2 text-end">Quick</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {openInvoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-3 py-2 font-mono-num font-semibold text-zinc-950 dark:text-white">
                    {inv.invoiceNumber}
                  </td>
                  <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
                    <DateText value={inv.dueDate} />
                  </td>
                  <td className="px-3 py-2 text-end">
                    <Money amount={inv.balanceDue} prefix={currencyPrefix} mode="signed" />
                  </td>
                  <td className="px-3 py-2 text-end">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={inv.balanceDue}
                      value={allocations[inv.id] ?? ''}
                      onChange={(e) => onChangeAllocation(inv.id, e.target.value)}
                      placeholder="0.00"
                      className="font-mono-num w-32 rounded-md border border-zinc-950/15 bg-white px-2 py-1 text-end text-xs text-zinc-950 dark:border-white/15 dark:bg-zinc-900 dark:text-white"
                    />
                  </td>
                  <td className="px-3 py-2 text-end">
                    <Button type="button" size="xs" variant="outline" onClick={() => onPayFullInvoice(inv.id, inv.balanceDue)}>
                      Pay Full
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-xs dark:bg-white/5">
        <span className="text-zinc-600 dark:text-zinc-300">
          Received <strong className="font-mono-num">{formatCurrency(cashAmount, currencyPrefix)}</strong>
          {whtAmount > 0 && (
            <> + Tax Withheld <strong className="font-mono-num">{formatCurrency(whtAmount, currencyPrefix)}</strong></>
          )}
          {' '}= <strong className="font-mono-num text-zinc-950 dark:text-white">{formatCurrency(totalReceipt, currencyPrefix)}</strong>
        </span>
        <span className="text-zinc-600 dark:text-zinc-300">
          Applied: <strong className="font-mono-num text-emerald-600 dark:text-emerald-400">{formatCurrency(allocatedSum, currencyPrefix)}</strong>
          {' '}· Advance Credit: <strong className="font-mono-num text-amber-600 dark:text-amber-400">{formatCurrency(advanceSurplus, currencyPrefix)}</strong>
        </span>
      </div>
    </div>
  );
}
