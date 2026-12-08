import { Ban, FileText } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PurchasePdfTarget } from './purchase-payments-table';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchaseBillsTableProps {
  bills: PurchasesOverviewDto['bills'];
  supById: Map<string, PurchasesOverviewDto['suppliers'][number]>;
  currencyPrefix: string;
  today: string;
  onOpenPdf: (target: PurchasePdfTarget) => void;
  onOpenVoid: (target: VoidDocumentTarget) => void;
}

export function PurchaseBillsTable({
  bills,
  supById,
  currencyPrefix,
  today,
  onOpenPdf,
  onOpenVoid,
}: PurchaseBillsTableProps) {
  return (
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
            <th className="px-4 py-3 text-end">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {bills.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                No supplier bills posted yet.
              </td>
            </tr>
          ) : (
            bills.map((bill) => {
              const sup = supById.get(bill.supplierId);

              return (
                <tr key={bill.id} className={bill.status === 'voided' ? 'opacity-55' : ''}>
                  <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">{bill.billNumber}</td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{bill.supplierName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={bill.billDate} /></td>
                  <td className="px-4 py-3 text-end font-mono-num">{formatCurrency(bill.total, currencyPrefix)}</td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold text-rose-600 dark:text-rose-400">{formatCurrency(bill.balanceDue, currencyPrefix)}</td>
                  <td className="px-4 py-3"><StatusBadge status={bill.status} /></td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onOpenPdf({
                            title: `Supplier Bill PDF — ${bill.billNumber}`,
                            url: `/api/purchases/bills/${encodeURIComponent(bill.id)}/pdf`,
                            filename: bill.billNumber,
                            supportsThermal: true,
                            sharePhone: sup?.phone ?? undefined,
                            summary: `Supplier Bill ${bill.billNumber} · ${bill.supplierName} · Total: ${formatCurrency(bill.total, currencyPrefix)} · Due: ${formatCurrency(bill.balanceDue, currencyPrefix)}`,
                          })
                        }
                      >
                        <FileText className="size-3.5" /> PDF
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onOpenPdf({
                            title: `Supplier Statement — ${bill.supplierName}`,
                            url: `/api/purchases/suppliers/${encodeURIComponent(bill.supplierId)}/statement/pdf`,
                            filename: `${sup?.accountNumber ?? 'supplier'}-statement`,
                            supportsThermal: false,
                            sharePhone: sup?.phone ?? undefined,
                          })
                        }
                      >
                        Statement
                      </Button>
                      {bill.docType === 'VI' && bill.status === 'approved' && bill.paid === 0 && (
                        <Button
                          size="xs"
                          variant="dangerOutline"
                          onClick={() =>
                            onOpenVoid({
                              title: `Void Bill ${bill.billNumber}`,
                              endpoint: `/api/purchases/bills/${encodeURIComponent(bill.id)}/void`,
                              voucherNo: bill.billNumber,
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
