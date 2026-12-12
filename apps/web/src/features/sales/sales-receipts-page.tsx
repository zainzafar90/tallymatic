import { useState } from 'react';
import { Ban, CheckCircle2, FileText, Plus, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { SortableHeader } from '../../components/ui/sortable-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { ReceiptAllocateDrawer, type AllocateAdvanceTarget } from './receipt-allocate-drawer';
import { ReceiptRowsButton } from './receipt-rows-dialog';
import { ReceiptRefundDialog, type ReceiptRefundTarget } from './receipt-refund-dialog';
import { paymentModeKey } from './sales-payment-modes';
import { SalesRegisterFilters } from './sales-register-filters';
import { useSalesRegisterFilters } from './use-sales-register-filters';
import { useSalesReceipts } from './sales-register.queries';

export interface SalesReceiptsPageProps {
  onNavigate: NavigateFn;
}

export function SalesReceiptsPage({ onNavigate }: SalesReceiptsPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const filters = useSalesRegisterFilters('receipts');
  const { sortBy, sortDir, handleSort, page, pageSize, setPage } = filters;
  const query = useSalesReceipts(filters.params);
  const [pdfReceipt, setPdfReceipt] = useState<{ id: string; voucherNo: string; customerName: string; customerPhone?: string; totalSettled: number } | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);
  const [refundTarget, setRefundTarget] = useState<ReceiptRefundTarget | null>(null);
  const [allocateTarget, setAllocateTarget] = useState<AllocateAdvanceTarget | null>(null);

  if (query.isError && !query.data) {
    return <QueryErrorState title={t('receipts.loadFailed')} error={query.error} onRetry={() => void query.refetch()} />;
  }

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('receipts.loading')} />;
  }

  const rows = query.data?.receipts ?? [];
  const totalReceipts = query.data?.totalReceipts ?? rows.length;

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('receipts.title')}
        subtitle={t('receipts.subtitle', { count: totalReceipts, total: totalReceipts.toLocaleString(), collected: isolateLtr(formatDisplayCurrency(query.data?.totalCollected ?? 0, currencyPrefix)) })}
        actions={
          <div className="flex flex-wrap gap-2">
            <ReceiptRowsButton />
            <Button size="xs" variant="primary" onClick={() => onNavigate('record-receipt')}>
              <Plus className="size-3.5" /> {t('invoices.recordReceipt')}
            </Button>
          </div>
        }
      />

      <SalesRegisterFilters filters={filters} bankAccounts={query.data?.bankAccounts} />

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <SortableHeader label={t('receipts.columns.dateReceipt')} sortKey="date" activeSortBy={sortBy} activeSortDir={sortDir} onSort={handleSort} />
              <SortableHeader label={t('common:fields.customer')} sortKey="customer" activeSortBy={sortBy} activeSortDir={sortDir} onSort={handleSort} />
              <SortableHeader label={t('receipts.columns.accountMethod')} sortKey="paymentMode" activeSortBy={sortBy} activeSortDir={sortDir} onSort={handleSort} />
              <th className="px-4 py-3 text-start">{t('receipts.columns.invoicesSettled')}</th>
              <SortableHeader label={t('receipts.columns.received')} sortKey="cashAmount" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={handleSort} />
              <SortableHeader label={t('receipts.columns.taxWithheld')} sortKey="whtAmount" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={handleSort} />
              <SortableHeader label={t('receipts.columns.totalSettled')} sortKey="totalSettled" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={handleSort} />
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  {t('receipts.empty')}
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isVoided = r.status === 'voided';
                const modeKey = paymentModeKey(r.paymentMode);
                const visibleInvs = r.allocatedInvoices.slice(0, 3);
                const extraInvCount = Math.max(0, r.allocatedInvoices.length - 3);

                return (
                  <tr key={r.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${isVoided ? 'opacity-55' : ''}`}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{r.voucherNo}</span>
                        {isVoided && <StatusBadge status="voided" className="text-[10px]" />}
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400"><DateText value={r.receiptDate} /></p>
                      {r.reference && <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={r.reference}>{t('invoices.columns.docNo')} {r.reference}</p>}
                      {r.notes && <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={r.notes}>{r.notes}</p>}
                    </td>
                    <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">
                      {r.customerName}
                      <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{r.customerAccountNo}</p>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {r.bankName} <Badge color="zinc" className="ms-1 text-[10px]">{modeKey ? t(modeKey) : r.paymentMode.replace('_', ' ')}</Badge>
                    </td>
                    <td title={r.allocatedInvoices.join(', ')} className="font-mono-num px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {visibleInvs.length > 0 ? visibleInvs.join(', ') : t('receipts.advanceCredit')}
                      {extraInvCount > 0 && <Badge color="zinc" className="ms-1 text-[10px]">+{extraInvCount}</Badge>}
                      {r.unallocated > 0 && !isVoided && (
                        <Badge color="amber" className="ms-1.5 text-[10px]">
                          {t('receipts.advance')} <span dir="ltr">{formatDisplayCurrency(r.unallocated, currencyPrefix)}</span>
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-end"><Money amount={r.cashAmount} prefix={currencyPrefix} className="text-zinc-950 dark:text-white" /></td>
                    <td className="font-mono-num px-4 py-3 text-end text-zinc-500 dark:text-zinc-400">
                      {r.whtAmount > 0 ? formatCurrency(r.whtAmount, '') : '—'}
                    </td>
                    <td className="px-4 py-3 text-end"><Money amount={r.totalSettled} prefix={currencyPrefix} mode="signed" /></td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex items-center gap-1">
                        <Button size="xs" variant="outline" onClick={() => setPdfReceipt({ id: r.id, voucherNo: r.voucherNo, customerName: r.customerName, customerPhone: r.customerPhone, totalSettled: r.totalSettled })}>
                          <FileText className="size-3.5" /> {t('receipts.pdf')}
                        </Button>
                        {!isVoided && r.unallocated > 0 && (
                          <Button size="xs" variant="outline" onClick={() => setAllocateTarget({ receiptId: r.id, voucherNo: r.voucherNo, customerName: r.customerName, unallocated: r.unallocated, defaultDate: r.receiptDate })}>
                            <CheckCircle2 className="size-3" /> {t('receipts.apply')}
                          </Button>
                        )}
                        {!isVoided && r.unallocated > 0 && (
                          <Button size="xs" variant="outline" onClick={() => setRefundTarget({ receiptId: r.id, voucherNo: r.voucherNo, customerName: r.customerName, defaultDate: r.receiptDate, suggestedAmount: r.unallocated })}>
                            <RotateCcw className="size-3" /> {t('receipts.refund')}
                          </Button>
                        )}
                        {!isVoided && (
                          <Button size="xs" variant="dangerOutline" onClick={() => setVoidTarget({ title: t('receipts.voidTitle', { voucherNo: r.voucherNo }), endpoint: `/api/sales/receipts/${encodeURIComponent(r.id)}/void`, voucherNo: r.voucherNo, defaultDate: r.receiptDate })}>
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
      </div>

      <PaginationBar page={page} pageSize={pageSize} total={totalReceipts} onPageChange={setPage} />

      <VoucherPdfModal
        isOpen={Boolean(pdfReceipt)}
        title={pdfReceipt ? t('receipts.pdfTitleWithNo', { voucherNo: pdfReceipt.voucherNo }) : t('receipts.pdfTitle')}
        basePdfUrl={pdfReceipt ? `/api/sales/receipts/${encodeURIComponent(pdfReceipt.id)}/pdf` : null}
        filename={pdfReceipt?.voucherNo ?? 'customer-receipt'}
        documentType="SR"
        sharePhone={pdfReceipt?.customerPhone}
        shareSummary={pdfReceipt ? t('receipts.shareSummary', { voucherNo: pdfReceipt.voucherNo, customer: pdfReceipt.customerName, settled: formatCurrency(pdfReceipt.totalSettled, currencyPrefix) }) : undefined}
        onClose={() => setPdfReceipt(null)}
      />
      <ReceiptAllocateDrawer key={allocateTarget?.receiptId ?? 'alloc'} target={allocateTarget} currencyPrefix={currencyPrefix} onClose={() => setAllocateTarget(null)} />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void'} target={voidTarget} onClose={() => setVoidTarget(null)} />
      <ReceiptRefundDialog key={refundTarget?.receiptId ?? 'rsr'} target={refundTarget} onClose={() => setRefundTarget(null)} />
    </div>
  );
}
