import { Ban, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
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
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-3 text-start">{t('payments.columns.voucher')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.supplier')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.date')}</th>
            <th className="px-4 py-3 text-end">{t('payments.columns.cashBank')}</th>
            <th className="px-4 py-3 text-end">{t('payments.columns.wht')}</th>
            <th className="px-4 py-3 text-end">{t('payments.columns.totalSettled')}</th>
            <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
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
              const isVoided = (pay as { status?: string }).status === 'voided';

              return (
                <tr key={pay.id} className={isVoided ? 'opacity-55' : ''}>
                  <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {pay.voucherNo} {isVoided && <StatusBadge status="voided" className="ms-1 text-[10px]" />}
                  </td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{pay.supplierName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={pay.paymentDate} /></td>
                  <td className="px-4 py-3 text-end font-mono-num">{formatDisplayCurrency(pay.cashAmount, currencyPrefix)}</td>
                  <td className="px-4 py-3 text-end font-mono-num text-zinc-500 dark:text-zinc-400">
                    {pay.whtAmount > 0 ? formatCurrency(pay.whtAmount, '') : '—'}
                  </td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatDisplayCurrency(pay.totalSettled, currencyPrefix)}
                  </td>
                  <td className="px-4 py-3 text-end">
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
                      {!isVoided && (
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
