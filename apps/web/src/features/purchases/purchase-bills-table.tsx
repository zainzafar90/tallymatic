import { Ban, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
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

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            {onSort ? (
              <>
                <SortableHeader label={t('bills.columns.number')} sortKey="number" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
                <SortableHeader label={t('common:fields.supplier')} sortKey="supplier" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
                <SortableHeader label={t('common:fields.date')} sortKey="date" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
                {hideCost ? (
                  <>
                    <th className="px-3 py-2.5 text-end">{t('common:fields.total')}</th>
                    <th className="px-3 py-2.5 text-end">{t('bills.columns.balanceDue')}</th>
                  </>
                ) : (
                  <>
                    <SortableHeader label={t('common:fields.total')} sortKey="total" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} className="px-3 py-2.5" />
                    <SortableHeader label={t('bills.columns.balanceDue')} sortKey="balanceDue" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} className="px-3 py-2.5" />
                  </>
                )}
                <SortableHeader label={t('common:fields.status')} sortKey="status" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
              </>
            ) : (
              <>
                <th className="px-3 py-2.5 text-start">{t('bills.columns.number')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.supplier')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.date')}</th>
                <th className="px-3 py-2.5 text-end">{t('common:fields.total')}</th>
                <th className="px-3 py-2.5 text-end">{t('bills.columns.balanceDue')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.status')}</th>
              </>
            )}
            <th className="px-3 py-2.5 text-end">{t('common:fields.actions')}</th>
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
              const isForeign = Boolean(bill.currencyCode && bill.currencyCode !== 'PKR');
              const billPrefix = isForeign ? (bill.currencyCode ?? currencyPrefix) : currencyPrefix;
              const displayTotal = isForeign ? (bill.totalTxn ?? bill.total) : bill.total;
              const displayDue = isForeign ? (bill.balanceDueTxn ?? bill.balanceDue) : bill.balanceDue;

              return (
                <tr key={bill.id} className={bill.status === 'voided' ? 'opacity-55' : ''}>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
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
                  </td>
                  <td className="max-w-[190px] truncate px-3 py-2.5 text-zinc-900 dark:text-zinc-100" title={bill.supplierName}>{bill.supplierName}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={bill.billDate} /></td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs">
                    <div>{hideCost ? 'Hidden' : formatDisplayCurrency(displayTotal, billPrefix)}</div>
                    {!hideCost && isForeign && <div className="text-[10px] text-zinc-400">{formatDisplayCurrency(bill.total, currencyPrefix)}</div>}
                  </td>
                  <td className={`whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs font-semibold ${!hideCost && displayDue > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-400 dark:text-zinc-500'}`}>
                    <div>{hideCost ? 'Hidden' : formatDisplayCurrency(displayDue, billPrefix)}</div>
                    {!hideCost && isForeign && bill.balanceDue > 0 && <div className="text-[10px] font-normal text-zinc-400">{formatDisplayCurrency(bill.balanceDue, currencyPrefix)}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5"><StatusBadge status={bill.status} /></td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end">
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
  );
}
