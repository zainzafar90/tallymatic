import { Ban, FileText } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchasePdfTarget {
  title: string;
  url: string;
  filename: string;
  supportsThermal: boolean;
  sharePhone?: string;
  summary?: string;
}

interface PurchasePaymentsTableProps {
  payments: PurchasesOverviewDto['payments'];
  supById: Map<string, PurchasesOverviewDto['suppliers'][number]>;
  currencyPrefix: string;
  today: string;
  onOpenPdf: (target: PurchasePdfTarget) => void;
  onOpenVoid: (target: VoidDocumentTarget) => void;
}

export function PurchasePaymentsTable({
  payments,
  supById,
  currencyPrefix,
  today,
  onOpenPdf,
  onOpenVoid,
}: PurchasePaymentsTableProps) {
  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-3 text-start">Voucher #</th>
            <th className="px-4 py-3 text-start">Supplier</th>
            <th className="px-4 py-3 text-start">Date</th>
            <th className="px-4 py-3 text-end">Cash / Bank</th>
            <th className="px-4 py-3 text-end">WHT</th>
            <th className="px-4 py-3 text-end">Total Settled</th>
            <th className="px-4 py-3 text-end">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {payments.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                No supplier payments recorded yet.
              </td>
            </tr>
          ) : (
            payments.map((pay) => {
              const sup = supById.get(pay.supplierId);
              const isVoided = (pay as { status?: string }).status === 'voided';

              return (
                <tr key={pay.id} className={isVoided ? 'opacity-55' : ''}>
                  <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {pay.voucherNo} {isVoided && <StatusBadge status="voided" className="ms-1 text-[10px]" />}
                  </td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{pay.supplierName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={pay.paymentDate} /></td>
                  <td className="px-4 py-3 text-end font-mono-num">{formatCurrency(pay.cashAmount, currencyPrefix)}</td>
                  <td className="px-4 py-3 text-end font-mono-num text-zinc-500 dark:text-zinc-400">
                    {pay.whtAmount > 0 ? formatCurrency(pay.whtAmount, '') : '—'}
                  </td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(pay.totalSettled, currencyPrefix)}
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onOpenPdf({
                            title: `Supplier Payment PDF — ${pay.voucherNo}`,
                            url: `/api/purchases/payments/${encodeURIComponent(pay.id)}/pdf`,
                            filename: pay.voucherNo,
                            supportsThermal: true,
                            sharePhone: sup?.phone ?? undefined,
                            summary: `Supplier Payment ${pay.voucherNo} · ${pay.supplierName} · Settled: ${formatCurrency(pay.totalSettled, currencyPrefix)}`,
                          })
                        }
                      >
                        <FileText className="size-3.5" /> Payment PDF
                      </Button>
                      {!isVoided && (
                        <Button
                          size="xs"
                          variant="dangerOutline"
                          onClick={() =>
                            onOpenVoid({
                              title: `Void Payment ${pay.voucherNo}`,
                              endpoint: `/api/purchases/payments/${encodeURIComponent(pay.id)}/void`,
                              voucherNo: pay.voucherNo,
                              defaultDate: today,
                            })
                          }
                        >
                          <Ban className="size-3" /> Void
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
