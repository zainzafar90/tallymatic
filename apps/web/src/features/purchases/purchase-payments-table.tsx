import { Ban, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchasePdfTarget {
  documentType?: 'VI' | 'VC' | 'VP' | 'GRNVI';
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
  hideCost?: boolean;
  canVoid?: boolean;
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
  onOpenPdf: (target: PurchasePdfTarget) => void;
  onOpenVoid: (target: VoidDocumentTarget) => void;
}

export function PurchasePaymentsTable({
  payments,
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
}: PurchasePaymentsTableProps) {
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            {onSort ? (
              <>
                <SortableHeader label={t('payments.columns.voucher')} sortKey="voucherNo" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
                <SortableHeader label={t('common:fields.supplier')} sortKey="supplier" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
                <SortableHeader label={t('common:fields.date')} sortKey="date" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} className="px-3 py-2.5" />
                {hideCost ? (
                  <th className="px-3 py-2.5 text-end">{t('payments.columns.cashBank')}</th>
                ) : (
                  <SortableHeader label={t('payments.columns.cashBank')} sortKey="cashAmount" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} className="px-3 py-2.5" />
                )}
                {hideCost ? (
                  <th className="px-3 py-2.5 text-end">{t('payments.columns.wht')}</th>
                ) : (
                  <SortableHeader label={t('payments.columns.wht')} sortKey="wht" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} className="px-3 py-2.5" />
                )}
                {hideCost ? (
                  <th className="px-3 py-2.5 text-end">{t('payments.columns.totalSettled')}</th>
                ) : (
                  <SortableHeader label={t('payments.columns.totalSettled')} sortKey="totalSettled" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} className="px-3 py-2.5" />
                )}
              </>
            ) : (
              <>
                <th className="px-3 py-2.5 text-start">{t('payments.columns.voucher')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.supplier')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.date')}</th>
                <th className="px-3 py-2.5 text-end">{t('payments.columns.cashBank')}</th>
                <th className="px-3 py-2.5 text-end">{t('payments.columns.wht')}</th>
                <th className="px-3 py-2.5 text-end">{t('payments.columns.totalSettled')}</th>
              </>
            )}
            <th className="px-3 py-2.5 text-end">{t('common:fields.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {payments.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                {t('payments.empty')}
              </td>
            </tr>
          ) : (
            payments.map((pay) => {
              const sup = supById.get(pay.supplierId);
              const isVoided = pay.status === 'voided';
              const isForeign = Boolean(pay.currencyCode && pay.currencyCode !== 'PKR');
              const payPrefix = isForeign ? (pay.currencyCode ?? currencyPrefix) : currencyPrefix;
              const fxGl = pay.realizedFxGainLoss ?? 0;
              let whtDisplay = '—';

              if (hideCost) {
                whtDisplay = 'Hidden';
              } else if (pay.whtAmount > 0) {
                whtDisplay = formatCurrency(pay.whtAmount, '');
              }

              return (
                <tr key={pay.id} className={isVoided ? 'opacity-55' : ''}>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    <div>
                      {pay.voucherNo}
                      {isForeign && (
                        <span className="ms-1 rounded bg-sky-500/10 px-1 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                          {pay.currencyCode}
                        </span>
                      )}
                      {isVoided && <StatusBadge status="voided" className="ms-1 text-[10px]" />}
                    </div>
                    {pay.notes && (
                      <p className="mt-0.5 max-w-[220px] truncate font-sans text-[11px] font-normal text-zinc-500 dark:text-zinc-400" title={pay.notes}>
                        {pay.notes}
                      </p>
                    )}
                    {!pay.notes && pay.reference && (
                      <p className="mt-0.5 max-w-[200px] truncate text-[10px] font-normal text-zinc-400" title={pay.reference}>
                        {pay.reference}
                      </p>
                    )}
                  </td>
                  <td className="max-w-[190px] truncate px-3 py-2.5 text-zinc-900 dark:text-zinc-100" title={pay.supplierName}>{pay.supplierName}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={pay.paymentDate} /></td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs">
                    <div>{hideCost ? 'Hidden' : formatDisplayCurrency(isForeign ? (pay.cashAmountTxn ?? pay.cashAmount) : pay.cashAmount, payPrefix)}</div>
                    {!hideCost && isForeign && <div className="text-[10px] text-zinc-400">{formatDisplayCurrency(pay.cashAmount, currencyPrefix)}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
                    {whtDisplay}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <div>{hideCost ? 'Hidden' : formatDisplayCurrency(pay.totalSettled, currencyPrefix)}</div>
                    {!hideCost && fxGl !== 0 && (
                      <div className={`text-[10px] font-medium ${fxGl > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        FX {fxGl > 0 ? '+' : ''}{formatDisplayCurrency(fxGl, currencyPrefix)}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onOpenPdf({
                            title: t('payments.pdfTitle', { number: pay.voucherNo }),
                            url: `/api/purchases/payments/${encodeURIComponent(pay.id)}/pdf`,
                            filename: pay.voucherNo,
                            supportsThermal: true,
                            documentType: 'VP',
                            sharePhone: sup?.phone ?? undefined,
                            summary: t('payments.summary', {
                              number: pay.voucherNo,
                              supplier: pay.supplierName,
                              settled: formatDisplayCurrency(pay.totalSettled, currencyPrefix),
                            }),
                          })
                        }
                      >
                        <FileText className="size-3.5" /> {t('actions.paymentPdf')}
                      </Button>
                      {canVoid && !isVoided && (
                        <Button
                          size="xs"
                          variant="dangerOutline"
                          onClick={() =>
                            onOpenVoid({
                              title: t('payments.voidTitle', { number: pay.voucherNo }),
                              endpoint: `/api/purchases/payments/${encodeURIComponent(pay.id)}/void`,
                              voucherNo: pay.voucherNo,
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
