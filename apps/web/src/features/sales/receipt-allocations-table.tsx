import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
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
  const { t } = useTranslation(['sales', 'common']);
  const totalOpen = customer?.openReceivable ?? 0;
  const allocatedSum = openInvoices.reduce((sum, inv) => sum + Math.max(0, Number(allocations[inv.id]) || 0), 0);
  const advanceSurplus = Math.max(0, totalReceipt - allocatedSum);

  return (
    <div className="space-y-3 rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
            {t('allocations.title', { n: openInvoices.length })}
          </h3>
          {customer && customer.openByUnit.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {customer.openByUnit.map((u) => (
                <Badge key={u.unitId} color="zinc" className="font-mono-num text-[11px]">
                  {u.unitName}: {formatDisplayCurrency(u.remaining, currencyPrefix)}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <Money amount={totalOpen} prefix={currencyPrefix} mode="party" className="text-sm" />
      </div>

      {openInvoices.length === 0 ? (
        <p className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
          {t('allocations.empty')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 text-[11px] uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 text-start">{t('allocations.columns.invoiceNo')}</th>
                <th className="px-3 py-2 text-start">{t('common:fields.dueDate')}</th>
                <th className="px-3 py-2 text-end">{t('invoices.columns.balanceDue')}</th>
                <th className="px-3 py-2 text-end">{t('allocations.columns.applyAmount')}</th>
                <th className="px-3 py-2 text-end">{t('allocations.columns.quick')}</th>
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
                      {t('inlineReceipt.payFull')}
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
          {t('allocations.received')} <strong className="font-mono-num">{formatDisplayCurrency(cashAmount, currencyPrefix)}</strong>
          {whtAmount > 0 && (
            <> + {t('receipts.columns.taxWithheld')} <strong className="font-mono-num">{formatDisplayCurrency(whtAmount, currencyPrefix)}</strong></>
          )}
          {' '}= <strong className="font-mono-num text-zinc-950 dark:text-white">{formatDisplayCurrency(totalReceipt, currencyPrefix)}</strong>
        </span>
        <span className="text-zinc-600 dark:text-zinc-300">
          {t('allocations.applied')} <strong className="font-mono-num text-emerald-600 dark:text-emerald-400">{formatDisplayCurrency(allocatedSum, currencyPrefix)}</strong>
          {' '}· {t('allocations.advanceCredit')} <strong className="font-mono-num text-amber-600 dark:text-amber-400">{formatDisplayCurrency(advanceSurplus, currencyPrefix)}</strong>
        </span>
      </div>
    </div>
  );
}
