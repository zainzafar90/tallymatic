import { Ban, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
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
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-3 text-start">{t('bills.columns.number')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.supplier')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.date')}</th>
            <th className="px-4 py-3 text-end">{t('common:fields.total')}</th>
            <th className="px-4 py-3 text-end">{t('bills.columns.balanceDue')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
            <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {bills.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                {t('bills.empty')}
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
                  <td className="px-4 py-3 text-end font-mono-num">{formatDisplayCurrency(bill.total, currencyPrefix)}</td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold text-rose-600 dark:text-rose-400">{formatDisplayCurrency(bill.balanceDue, currencyPrefix)}</td>
                  <td className="px-4 py-3"><StatusBadge status={bill.status} /></td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onOpenPdf({
                            title: t('bills.pdfTitle', { number: bill.billNumber }),
                            url: `/api/purchases/bills/${encodeURIComponent(bill.id)}/pdf`,
                            filename: bill.billNumber,
                            supportsThermal: true,
                            sharePhone: sup?.phone ?? undefined,
                            summary: t('bills.summary', {
                              number: bill.billNumber,
                              supplier: bill.supplierName,
                              total: formatDisplayCurrency(bill.total, currencyPrefix),
                              due: formatDisplayCurrency(bill.balanceDue, currencyPrefix),
                            }),
                          })
                        }
                      >
                        <FileText className="size-3.5" /> {t('actions.pdf')}
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onOpenPdf({
                            title: t('bills.statementTitle', { supplier: bill.supplierName }),
                            url: `/api/purchases/suppliers/${encodeURIComponent(bill.supplierId)}/statement/pdf`,
                            filename: `${sup?.accountNumber ?? 'supplier'}-statement`,
                            supportsThermal: false,
                            sharePhone: sup?.phone ?? undefined,
                          })
                        }
                      >
                        {t('actions.statement')}
                      </Button>
                      {bill.docType === 'VI' && bill.status === 'approved' && bill.paid === 0 && (
                        <Button
                          size="xs"
                          variant="dangerOutline"
                          onClick={() =>
                            onOpenVoid({
                              title: t('bills.voidTitle', { number: bill.billNumber }),
                              endpoint: `/api/purchases/bills/${encodeURIComponent(bill.id)}/void`,
                              voucherNo: bill.billNumber,
                              defaultDate: today,
                            })
                          }
                        >
                          <Ban className="size-3" /> {t('common:actions.void')}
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
