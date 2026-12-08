import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import { StatusBadge } from '../../components/ui/status-badge';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PrintTemplateKind } from './invoice-print-modal';
import { SalesInvoiceRowActions } from './sales-invoice-row-actions';
import type { SalesRegisterInvoiceRow } from './sales-register.api';

export interface SalesInvoicesTableProps {
  rows: SalesRegisterInvoiceRow[];
  currencyPrefix: string;
  defaultTpl: PrintTemplateKind;
  onPrint: (invoiceId: string, tpl: PrintTemplateKind) => void;
  onRecordReceipt: (customerId: string, invoiceId: string) => void;
  onDuplicate: (invoiceId: string) => void;
  onQuickReturn: (customerId: string, invoiceId: string) => void;
  onIssueCredit: (invoiceId: string) => void;
  onOffsetCredit: (inv: SalesRegisterInvoiceRow) => void;
  onVoid: (target: VoidDocumentTarget) => void;
}

export function SalesInvoicesTable({
  rows,
  currencyPrefix,
  defaultTpl,
  onPrint,
  onRecordReceipt,
  onDuplicate,
  onQuickReturn,
  onIssueCredit,
  onOffsetCredit,
  onVoid,
}: SalesInvoicesTableProps) {
  const { t } = useTranslation(['sales', 'common']);

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <table className="w-full text-start text-xs">
        <thead>
          <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
            <th className="px-4 py-3 text-start">{t('invoices.columns.dateNumber')}</th>
            <th className="px-3 py-3 text-start">{t('invoices.columns.docNo')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.customer')}</th>
            <th className="px-4 py-3 text-start">{t('invoices.columns.divisions')}</th>
            <th className="px-4 py-3 text-end">{t('common:fields.total')}</th>
            <th className="px-4 py-3 text-end">{t('invoices.columns.balanceDue')}</th>
            <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
            <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                {t('invoices.empty')}
              </td>
            </tr>
          ) : (
            rows.map((inv) => {
              const displayStatus = inv.status !== 'voided' && inv.balanceDue <= 0 ? 'settled' : inv.status;

              return (
                <tr key={inv.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${inv.status === 'voided' ? 'opacity-55' : ''}`}>
                  <td className="whitespace-nowrap px-4 py-3">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <Badge color={inv.docType === 'SC' ? 'amber' : 'zinc'} className="shrink-0 px-1.5 py-0 text-[10px]">
                        {inv.docType === 'SC' ? t('print.creditNote') : t('print.invoice')}
                      </Badge>
                      <span className="font-mono-num whitespace-nowrap font-semibold text-zinc-950 dark:text-white">{inv.invoiceNumber}</span>
                    </div>
                    <p className="mt-0.5 whitespace-nowrap text-[11px] text-zinc-500">
                      <DateText value={inv.invoiceDate} /> · {t('invoices.due')} <DateText value={inv.dueDate} />
                    </p>
                  </td>
                  <td className="max-w-[140px] truncate px-3 py-3 text-zinc-600 dark:text-zinc-300" title={inv.reference}>
                    {inv.reference || '—'}
                  </td>
                  <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{inv.customerName}</td>
                  <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400">{inv.divisions.join(', ') || t('common:status.general')}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-end"><Money amount={inv.total} prefix={currencyPrefix} className="text-zinc-950 dark:text-white" /></td>
                  <td className="whitespace-nowrap px-4 py-3 text-end"><Money amount={inv.balanceDue} prefix={currencyPrefix} mode="signed" /></td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1">
                      <StatusBadge status={displayStatus} />
                      {inv.daysPastDue === 0 && <Badge color="amber">{t('invoices.dueToday')}</Badge>}
                      {inv.daysPastDue !== null && inv.daysPastDue !== undefined && inv.daysPastDue > 0 && (
                        <Badge color="rose">{t('invoices.overdueDays', { count: inv.daysPastDue })}</Badge>
                      )}
                    </div>
                  </td>
                  <SalesInvoiceRowActions
                    invoice={inv}
                    defaultTpl={defaultTpl}
                    onPrint={(tpl) => onPrint(inv.id, tpl)}
                    onRecordReceipt={() => onRecordReceipt(inv.customerId, inv.id)}
                    onDuplicate={() => onDuplicate(inv.id)}
                    onQuickReturn={() => onQuickReturn(inv.customerId, inv.id)}
                    onIssueCredit={() => onIssueCredit(inv.id)}
                    onOffsetCredit={() => onOffsetCredit(inv)}
                    onVoid={onVoid}
                  />
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
