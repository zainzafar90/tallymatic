import { Pencil, Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NavigateFn } from '../../app/nav-items';
import { DocumentReviewButton } from '../governance/document-review';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
import { QuotationStatusMenu } from './quotation-status-menu';
import type { QuotationListRow } from './quotations.api';

export interface QuotationsTableProps {
  rows: QuotationListRow[];
  currencyPrefix: string;
  sortBy: string;
  sortDir: SortDir;
  onSort: (key: string) => void;
  busy: boolean;
  onNavigate: NavigateFn;
  onApprove: (row: QuotationListRow) => void;
  onAction: (row: QuotationListRow, action: 'reject' | 'reopen' | 'convert') => void;
  onPrintQuote: (quoteId: string) => void;
  onPrintInvoice: (invoiceId: string) => void;
}

export function QuotationsTable({
  rows, currencyPrefix, sortBy, sortDir, onSort, busy, onNavigate, onApprove, onAction, onPrintQuote, onPrintInvoice,
}: QuotationsTableProps) {
  const { t } = useTranslation(['sales', 'common']);
  const sort = { activeSortBy: sortBy, activeSortDir: sortDir, onSort };

  return (
    <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <table className="w-full text-start text-xs">
        <thead>
          <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
            <SortableHeader {...sort} label={t('common:fields.date')} sortKey="date" />
            <SortableHeader {...sort} label={t('quotations.columns.quotationNo')} sortKey="number" />
            <SortableHeader {...sort} label={t('quotations.columns.docNo')} sortKey="reference" />
            <SortableHeader {...sort} label={t('common:fields.customer')} sortKey="customer" />
            <SortableHeader {...sort} label={t('lines.columns.qty')} sortKey="qty" align="end" />
            <SortableHeader {...sort} label={t('common:fields.total')} sortKey="total" align="end" />
            <SortableHeader {...sort} label={t('common:fields.status')} sortKey="status" />
            <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                {t('pipeline.noQuotations')}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                <td className="px-4 py-3 whitespace-nowrap text-zinc-600 dark:text-zinc-300">
                  <DateText value={row.docDate} />
                </td>
                <td className="px-3 py-3 font-mono-num font-semibold text-zinc-950 dark:text-white">
                  <button
                    type="button"
                    onClick={() => onNavigate('sales-quotation-workbench', { quoteId: row.id })}
                    className="cursor-pointer hover:text-emerald-600 dark:hover:text-emerald-400"
                  >
                    {row.docNumber}
                  </button>
                </td>
                <td className="max-w-[140px] truncate px-3 py-3 text-zinc-600 dark:text-zinc-300" title={row.reference}>
                  {row.reference || '—'}
                </td>
                <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">
                  <span>{row.customerName}</span>
                  {row.customerAccountNo && (
                    <span className="ms-1.5 text-[11px] text-zinc-400">{row.customerAccountNo}</span>
                  )}
                </td>
                <td className="font-mono-num px-3 py-3 text-end text-zinc-700 dark:text-zinc-300">{row.totalQty}</td>
                <td className="px-4 py-3 text-end"><Money amount={row.total} prefix={currencyPrefix} /></td>
                <td className="px-4 py-3">
                  <QuotationStatusMenu
                    row={row}
                    busy={busy}
                    onApprove={() => onApprove(row)}
                    onConvert={() => onAction(row, 'convert')}
                    onReject={() => onAction(row, 'reject')}
                    onReopen={() => onAction(row, 'reopen')}
                    onPrintInvoice={onPrintInvoice}
                  />
                </td>
                <td className="px-4 py-3 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <DocumentReviewButton id={row.id} status={row.status} type="SQ" />
                    <Button size="xs" variant="outline" onClick={() => onNavigate('sales-quotation-workbench', { quoteId: row.id })}>
                      <Pencil className="size-3" /> {row.status === 'in_progress' ? t('common:actions.edit') : t('quotations.actions.view')}
                    </Button>
                    <Button size="xs" variant="outline" onClick={() => onPrintQuote(row.id)}>
                      <Printer className="size-3" /> {t('common:actions.print')}
                    </Button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
