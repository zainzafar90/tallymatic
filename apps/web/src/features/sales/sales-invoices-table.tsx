import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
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
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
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

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <table className="w-full text-start text-xs">
        <thead>
          <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
            {onSort ? (
              <>
                <SortableHeader label={t('invoices.columns.dateNumber')} sortKey="date" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                <SortableHeader label={t('common:fields.customer')} sortKey="customer" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                <SortableHeader label={t('common:fields.total')} sortKey="total" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} />
                <SortableHeader label={t('invoices.columns.balanceDue')} sortKey="balanceDue" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} />
                <SortableHeader label={t('common:fields.status')} sortKey="status" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
              </>
            ) : (
              <>
                <th className="px-4 py-3 text-start">{t('invoices.columns.dateNumber')}</th>
                <th className="px-4 py-3 text-start">{t('common:fields.customer')}</th>
                <th className="px-4 py-3 text-end">{t('common:fields.total')}</th>
                <th className="px-4 py-3 text-end">{t('invoices.columns.balanceDue')}</th>
                <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
              </>
            )}
            <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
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
                  <td className="px-4 py-3">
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
