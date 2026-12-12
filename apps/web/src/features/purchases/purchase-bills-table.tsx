import { Ban, FileText, PackageCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import type { SortDir } from '../../components/ui/sortable-header';
import { useRegisterColumns } from '../views/register-columns';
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
  hideCost?: boolean;
  canVoid?: boolean;
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
  onOpenPdf: (target: PurchasePdfTarget) => void;
  onOpenVoid: (target: VoidDocumentTarget) => void;
}

export function PurchaseBillsTable({
  bills,
  supById,
  currencyPrefix,
  today,
  hideCost = false,
  canVoid = true,
  sortBy,
  sortDir = 'desc',
  onSort,
  onOpenPdf,
  onOpenVoid,
}: PurchaseBillsTableProps) {
  const { t } = useTranslation(['purchases', 'common']);
  const columns = useRegisterColumns('supplier-bills', [
    { key: 'number', label: t('bills.columns.number') },
    { key: 'supplier', label: t('common:fields.supplier') },
    { key: 'date', label: t('common:fields.date') },
    { key: 'total', label: t('common:fields.total'), align: 'end', sortable: !hideCost },
    { key: 'balanceDue', label: t('bills.columns.balanceDue'), align: 'end', sortable: !hideCost },
    { key: 'status', label: t('common:fields.status') },
  ], { sortBy, sortDir, onSort });

  return (
    <>
      {columns.editor}
      <TableContainer>
        <table style={columns.style} className={`min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10 ${columns.wrap}`}>
          {columns.widths}
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              {columns.headers}
              <th className="px-3 py-2.5 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {bills.length === 0 ? (
              <tr>
                <td colSpan={columns.span} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  {t('bills.empty')}
                </td>
              </tr>
            ) : (
              bills.map((bill) => {
                const sup = supById.get(bill.supplierId);
                const isForeign = Boolean(bill.currencyCode && bill.currencyCode !== 'PKR');
                const billPrefix = isForeign ? (bill.currencyCode ?? currencyPrefix) : currencyPrefix;
                const displayTotal = isForeign ? (bill.totalTxn ?? bill.total) : bill.total;
                const displayDue = isForeign ? (bill.balanceDueTxn ?? bill.balanceDue) : bill.balanceDue;
                const receiptTitle = t('goods.billReceipt', { number: bill.billNumber });
                const receipt = bill.canPrintGoodsReceipt && (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="-ms-1.5 px-1.5 font-sans"
                    aria-label={receiptTitle}
                    onClick={() => onOpenPdf({
                      title: receiptTitle,
                      url: `/api/purchases/bills/${encodeURIComponent(bill.id)}/goods-receipt/pdf`,
                      filename: `GRNVI-${bill.billNumber}`,
                      documentType: 'GRNVI',
                      supportsThermal: false,
                    })}
                  >
                    <PackageCheck className="size-3.5" /> {t('goods.receipt')}
                  </Button>
                );

                return (
                  <tr key={bill.id} className={bill.status === 'voided' ? 'opacity-55' : ''}>
                    <td hidden={columns.hidden('number')} className="whitespace-nowrap px-3 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                      <div className="flex items-center gap-1">
                        <span>{bill.billNumber}</span>
                        {isForeign && (
                          <span className="rounded bg-sky-500/10 px-1 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                            {bill.currencyCode}
                          </span>
                        )}
                      </div>
                      {bill.shipmentRef && <p className="mt-0.5 text-[10px] font-normal text-zinc-400">{bill.shipmentRef}</p>}
                      {bill.reference && <p className="mt-0.5 max-w-[200px] truncate text-[10px] font-normal text-zinc-400" title={bill.reference}>{bill.reference}</p>}
                      {bill.notes && <p className="mt-0.5 max-w-[220px] truncate font-sans text-[11px] font-normal text-zinc-500 dark:text-zinc-400" title={bill.notes}>{bill.notes}</p>}
                      {!columns.hidden('number') && receipt}
                    </td>
                    <td hidden={columns.hidden('supplier')} className="max-w-[190px] truncate px-3 py-2.5 text-zinc-900 dark:text-zinc-100" title={bill.supplierName}>{bill.supplierName}</td>
                    <td hidden={columns.hidden('date')} className="whitespace-nowrap px-3 py-2.5 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={bill.billDate} /></td>
                    <td hidden={columns.hidden('total')} className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs">
                      <div>{hideCost ? 'Hidden' : formatDisplayCurrency(displayTotal, billPrefix)}</div>
                      {!hideCost && isForeign && <div className="text-[10px] text-zinc-400">{formatDisplayCurrency(bill.total, currencyPrefix)}</div>}
                    </td>
                    <td hidden={columns.hidden('balanceDue')} className={`whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs font-semibold ${!hideCost && displayDue > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-400 dark:text-zinc-500'}`}>
                      <div>{hideCost ? 'Hidden' : formatDisplayCurrency(displayDue, billPrefix)}</div>
                      {!hideCost && isForeign && bill.balanceDue > 0 && <div className="text-[10px] font-normal text-zinc-400">{formatDisplayCurrency(bill.balanceDue, currencyPrefix)}</div>}
                    </td>
                    <td hidden={columns.hidden('status')} className="whitespace-nowrap px-3 py-2.5"><StatusBadge status={bill.status} /></td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-end">
                      <div className="inline-flex items-center gap-1.5">
                        {columns.hidden('number') && receipt}
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            onOpenPdf({
                              title: t('bills.pdfTitle', { number: bill.billNumber }),
                              url: `/api/purchases/bills/${encodeURIComponent(bill.id)}/pdf`,
                              filename: bill.billNumber,
                              documentType: bill.docType === 'VC' ? 'VC' : 'VI',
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
                        {canVoid && bill.docType === 'VI' && bill.status === 'approved' && bill.paid === 0 && (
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
    </>
  );
}
