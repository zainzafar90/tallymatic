import { useMemo, useState } from 'react';
import { Ban, CheckCircle2, FileText, Plus, RotateCcw, Search } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { ReceiptAllocateDrawer, type AllocateAdvanceTarget } from './receipt-allocate-drawer';
import { ReceiptRefundDialog, type ReceiptRefundTarget } from './receipt-refund-dialog';
import { useSalesReceipts } from './sales-register.queries';

export interface SalesReceiptsPageProps {
  onNavigate: NavigateFn;
}

export function SalesReceiptsPage({ onNavigate }: SalesReceiptsPageProps) {
  const { t } = useLocale();
  const query = useSalesReceipts();
  const [search, setSearch] = useState('');
  const [pdfReceipt, setPdfReceipt] = useState<{ id: string; voucherNo: string; customerName: string; customerPhone?: string; totalSettled: number } | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);
  const [refundTarget, setRefundTarget] = useState<ReceiptRefundTarget | null>(null);
  const [allocateTarget, setAllocateTarget] = useState<AllocateAdvanceTarget | null>(null);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = query.data?.receipts ?? [];

    if (!q) {
      return list;
    }

    return list.filter(
      (r) =>
        r.voucherNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.reference.toLowerCase().includes(q)
    );
  }, [query.data, search]);

  if (query.isError) {
    return <QueryErrorState title="Failed to load customer receipts" error={query.error} onRetry={() => void query.refetch()} />;
  }

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading customer receipts...</div>;
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Customer Receipts"
        subtitle={`${rows.length} receipt(s) · Total Collected: ${formatCurrency(query.data?.totalCollected ?? 0, t.currencyPrefix)}`}
        actions={
          <Button size="xs" variant="primary" onClick={() => onNavigate('record-receipt')}>
            <Plus className="size-3.5" /> Record Receipt
          </Button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search receipt #, customer, or reference..." hasLeadingIcon />
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3 text-start">Date / Receipt #</th>
              <th className="px-4 py-3 text-start">Customer</th>
              <th className="px-4 py-3 text-start">Account &amp; Method</th>
              <th className="px-4 py-3 text-start">Invoices Settled</th>
              <th className="px-4 py-3 text-end">Received</th>
              <th className="px-4 py-3 text-end">Tax Withheld</th>
              <th className="px-4 py-3 text-end">Total Settled</th>
              <th className="px-4 py-3 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-zinc-500 dark:text-zinc-400">
                  No customer receipts found.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isVoided = (r as { status?: string }).status === 'voided';

                return (
                  <tr key={r.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${isVoided ? 'opacity-55' : ''}`}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{r.voucherNo}</span>
                        {isVoided && <StatusBadge status="voided" className="text-[10px]" />}
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400"><DateText value={r.receiptDate} /></p>
                    </td>
                    <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{r.customerName}</td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {r.bankName} <Badge color="zinc" className="ms-1 text-[10px]">{r.paymentMode.replace('_', ' ')}</Badge>
                    </td>
                    <td className="font-mono-num px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {r.allocatedInvoices.join(', ') || 'Advance Credit'}
                      {r.unallocated > 0 && !isVoided && (
                        <Badge color="amber" className="ms-1.5 text-[10px]">
                          Advance: {formatCurrency(r.unallocated, t.currencyPrefix)}
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-end"><Money amount={r.cashAmount} prefix={t.currencyPrefix} className="text-zinc-950 dark:text-white" /></td>
                    <td className="font-mono-num px-4 py-3 text-end text-zinc-500 dark:text-zinc-400">
                      {r.whtAmount > 0 ? formatCurrency(r.whtAmount, '') : '—'}
                    </td>
                    <td className="px-4 py-3 text-end"><Money amount={r.totalSettled} prefix={t.currencyPrefix} mode="signed" /></td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex items-center gap-1">
                        <Button size="xs" variant="outline" onClick={() => setPdfReceipt({ id: r.id, voucherNo: r.voucherNo, customerName: r.customerName, customerPhone: (r as { customerPhone?: string }).customerPhone, totalSettled: r.totalSettled })}>
                          <FileText className="size-3.5" /> PDF
                        </Button>
                        {!isVoided && r.unallocated > 0 && (
                          <Button size="xs" variant="outline" onClick={() => setAllocateTarget({ receiptId: r.id, voucherNo: r.voucherNo, customerName: r.customerName, unallocated: r.unallocated, defaultDate: r.receiptDate })}>
                            <CheckCircle2 className="size-3" /> Apply
                          </Button>
                        )}
                        {!isVoided && r.unallocated > 0 && (
                          <Button size="xs" variant="outline" onClick={() => setRefundTarget({ receiptId: r.id, voucherNo: r.voucherNo, customerName: r.customerName, defaultDate: r.receiptDate, suggestedAmount: r.unallocated })}>
                            <RotateCcw className="size-3" /> Refund
                          </Button>
                        )}
                        {!isVoided && (
                          <Button size="xs" variant="dangerOutline" onClick={() => setVoidTarget({ title: `Void Receipt ${r.voucherNo}`, endpoint: `/api/sales/receipts/${encodeURIComponent(r.id)}/void`, voucherNo: r.voucherNo, defaultDate: r.receiptDate })}>
                            <Ban className="size-3" /> Void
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

      <VoucherPdfModal
        isOpen={Boolean(pdfReceipt)}
        title={pdfReceipt ? `Receipt PDF — ${pdfReceipt.voucherNo}` : 'Receipt PDF'}
        basePdfUrl={pdfReceipt ? `/api/sales/receipts/${encodeURIComponent(pdfReceipt.id)}/pdf` : null}
        filename={pdfReceipt?.voucherNo ?? 'customer-receipt'}
        sharePhone={pdfReceipt?.customerPhone}
        shareSummary={pdfReceipt ? `Receipt ${pdfReceipt.voucherNo} · ${pdfReceipt.customerName} · Settled: ${formatCurrency(pdfReceipt.totalSettled, t.currencyPrefix)}` : undefined}
        onClose={() => setPdfReceipt(null)}
      />
      <ReceiptAllocateDrawer key={allocateTarget?.receiptId ?? 'alloc'} target={allocateTarget} currencyPrefix={t.currencyPrefix} onClose={() => setAllocateTarget(null)} />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void'} target={voidTarget} onClose={() => setVoidTarget(null)} />
      <ReceiptRefundDialog key={refundTarget?.receiptId ?? 'rsr'} target={refundTarget} onClose={() => setRefundTarget(null)} />
    </div>
  );
}
