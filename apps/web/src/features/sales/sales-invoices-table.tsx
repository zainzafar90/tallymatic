import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import type { SortDir } from '../../components/ui/sortable-header';
import { useRegisterColumns } from '../views/register-columns';
import { StatusBadge } from '../../components/ui/status-badge';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import type { PrintTemplateKind } from './invoice-print-modal';
import { SalesInvoiceRowActions } from './sales-invoice-row-actions';
import type { SalesRegisterInvoiceRow } from './sales-register.api';

const RESTOCK_LABEL_KEYS: Record<'good_stock' | 'quarantine_claim' | 'mixed', ParseKeys<'sales'>> = {
  good_stock: 'invoices.returnRestock.good_stock',
  quarantine_claim: 'invoices.returnRestock.quarantine_claim',
  mixed: 'invoices.returnRestock.mixed',
};

export interface SalesInvoicesTableProps {
  rows: SalesRegisterInvoiceRow[];
  returnsMode: boolean;
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
  currencyPrefix: string;
  defaultTpl: PrintTemplateKind;
  onPrint: (invoiceId: string, tpl: PrintTemplateKind, manualStyle?: boolean) => void;
  onRecordReceipt: (customerId: string, invoiceId: string) => void;
  onDuplicate: (invoiceId: string) => void;
  onQuickReturn: (customerId: string, invoiceId: string) => void;
  onIssueCredit: (invoiceId: string) => void;
  onOffsetCredit: (inv: SalesRegisterInvoiceRow) => void;
  onVoid: (target: VoidDocumentTarget) => void;
}

export function SalesInvoicesTable({
  rows,
  returnsMode,
  sortBy,
  sortDir = 'desc',
  onSort,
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
  const columns = useRegisterColumns(returnsMode ? 'sales-returns' : 'sales-invoices', [
    { key: 'date', label: t('invoices.columns.dateNumber') },
    { key: 'customer', label: t('common:fields.customer') },
    { key: 'total', label: t('common:fields.total'), align: 'end' },
    { key: 'balanceDue', label: t('invoices.columns.balanceDue'), align: 'end' },
    { key: 'status', label: t('common:fields.status') },
  ], { sortBy, sortDir, onSort });

  return (
    <>
      {columns.editor}
      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table style={columns.style} className={`w-full text-start text-xs ${columns.wrap}`}>
          {columns.widths}
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              {columns.headers}
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.span} className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  {t('invoices.empty')}
                </td>
              </tr>
            ) : (
              rows.map((inv) => {
                const displayStatus = inv.status !== 'voided' && inv.balanceDue <= 0 ? 'settled' : inv.status;

                return (
                  <tr key={inv.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${inv.status === 'voided' ? 'opacity-55' : ''}`}>
                    <td hidden={columns.hidden('date')} className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <Badge color={inv.docType === 'SC' ? 'amber' : 'zinc'} className="shrink-0 px-1.5 py-0 text-[10px]">
                          {inv.docType === 'SC' ? t('print.creditNote') : t('print.invoice')}
                        </Badge>
                        <span className="font-mono-num whitespace-nowrap font-semibold text-zinc-950 dark:text-white">{inv.invoiceNumber}</span>
                      </div>
                      <p className="mt-0.5 whitespace-nowrap text-[11px] text-zinc-500">
                        <DateText value={inv.invoiceDate} /> · {t('invoices.due')} <DateText value={inv.dueDate} />
                      </p>
                      {inv.reference && (
                        <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-zinc-400" title={inv.reference}>
                          {t('invoices.columns.docNo')}: {inv.reference}
                        </p>
                      )}
                      {inv.notes && (
                        <p className="mt-0.5 max-w-[240px] truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={inv.notes}>
                          {inv.notes}
                        </p>
                      )}
                    </td>
                    <td hidden={columns.hidden('customer')} className="px-4 py-3">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">{inv.customerName}</p>
                      <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{inv.customerAccountNo} · {inv.divisions.join(', ') || t('common:status.general')}</p>
                      {inv.docType === 'SC' && inv.returnItems && inv.returnItems.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="max-w-[210px] truncate text-zinc-600 dark:text-zinc-300" title={inv.returnItems.map((it) => `${it.qty}× ${it.productName}`).join(', ')}>
                            {inv.returnItems[0]?.qty}× {inv.returnItems[0]?.productName}
                            {inv.returnItems.length > 1 && ` (+${inv.returnItems.length - 1})`}
                          </span>
                          {inv.restockType && (
                            <Badge color={inv.restockType === 'quarantine_claim' ? 'amber' : 'emerald'} className="px-1.5 py-0 text-[10px]">
                              {t(RESTOCK_LABEL_KEYS[inv.restockType])}
                            </Badge>
                          )}
                        </div>
                      )}
                    </td>
                    <td hidden={columns.hidden('total')} className="whitespace-nowrap px-4 py-3 text-end"><Money amount={inv.total} prefix={currencyPrefix} className="text-zinc-950 dark:text-white" /></td>
                    <td hidden={columns.hidden('balanceDue')} className="whitespace-nowrap px-4 py-3 text-end"><Money amount={inv.balanceDue} prefix={currencyPrefix} mode="signed" /></td>
                    <td hidden={columns.hidden('status')} className="px-4 py-3">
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
                      onPrint={(tpl, manualStyle) => onPrint(inv.id, tpl, manualStyle)}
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
    </>
  );
}
