import { useState } from 'react';
import { Banknote, FilePlus2, FileText } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { usePurchasesOverview } from './purchases.queries';
import { SupplierBillDrawer } from './supplier-bill-drawer';
import { SupplierPaymentDrawer } from './supplier-payment-drawer';

interface PdfTarget {
  title: string;
  url: string;
  filename: string;
  supportsThermal: boolean;
  sharePhone?: string;
  summary?: string;
}

export function PurchasesPage() {
  const [tab, setTab] = useState<'bills' | 'payments'>('bills');
  const [isBillOpen, setIsBillOpen] = useState(false);
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [pdfTarget, setPdfTarget] = useState<PdfTarget | null>(null);

  const { t } = useLocale();
  const purchasesQuery = usePurchasesOverview();

  if (purchasesQuery.isPending && !purchasesQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading purchases &amp; payables...</div>;
  }

  if (purchasesQuery.isError || !purchasesQuery.data) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load supplier payables.</span>
        <Button size="xs" variant="outline" onClick={() => void purchasesQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  const data = purchasesQuery.data;
  const supById = new Map(data.suppliers.map((s) => [s.id, s]));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Purchases & Supplier Khata"
        subtitle="Supplier bills with Dual-Clock stock lots, 3-way PO tracking, backend vector PDFs, and Cash + WHT payouts"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setIsPayOpen(true)}>
              <Banknote className="size-4" />
              <span>Pay Supplier</span>
            </Button>
            <Button size="sm" variant="primary" onClick={() => setIsBillOpen(true)}>
              <FilePlus2 className="size-4" />
              <span>Record Bill (VI)</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-4">
          <p className="text-xs font-medium text-rose-700 dark:text-rose-300">You&apos;ll Give (Open AP)</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-rose-600 dark:text-rose-400">{formatCurrency(data.summary.totalPayables, t.currencyPrefix)}</p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Paid (VP/VPW)</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">{formatCurrency(data.summary.totalPaid, t.currencyPrefix)}</p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Open Supplier Bills</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">{data.summary.openBills}</p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Open Purchase Orders</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">{data.summary.openOrders}</p>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <Button size="xs" variant={tab === 'bills' ? 'dark' : 'outline'} onClick={() => setTab('bills')}>
          Supplier Bills ({data.bills.length})
        </Button>
        <Button size="xs" variant={tab === 'payments' ? 'dark' : 'outline'} onClick={() => setTab('payments')}>
          Supplier Payments ({data.payments.length})
        </Button>
      </div>

      {tab === 'bills' ? (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
            <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-3 text-start">Bill #</th>
                <th className="px-4 py-3 text-start">Supplier</th>
                <th className="px-4 py-3 text-start">Date</th>
                <th className="px-4 py-3 text-end">Total</th>
                <th className="px-4 py-3 text-end">Balance Due</th>
                <th className="px-4 py-3 text-start">Status</th>
                <th className="px-4 py-3 text-end">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.bills.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">No supplier bills posted yet.</td></tr>
              ) : (
                data.bills.map((bill) => {
                  const sup = supById.get(bill.supplierId);

                  return (
                    <tr key={bill.id}>
                      <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">{bill.billNumber}</td>
                      <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{bill.supplierName}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400">{bill.billDate}</td>
                      <td className="px-4 py-3 text-end font-mono-num">{formatCurrency(bill.total, t.currencyPrefix)}</td>
                      <td className="px-4 py-3 text-end font-mono-num font-semibold text-rose-600 dark:text-rose-400">{formatCurrency(bill.balanceDue, t.currencyPrefix)}</td>
                      <td className="px-4 py-3"><Badge color={bill.status === 'paid' ? 'emerald' : 'amber'}>{bill.status}</Badge></td>
                      <td className="px-4 py-3 text-end">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="xs" variant="outline" onClick={() => setPdfTarget({ title: `Supplier Bill PDF — ${bill.billNumber}`, url: `/api/purchases/bills/${encodeURIComponent(bill.id)}/pdf`, filename: bill.billNumber, supportsThermal: true, sharePhone: sup?.phone ?? undefined, summary: `Supplier Bill ${bill.billNumber} · ${bill.supplierName} · Total: ${formatCurrency(bill.total, t.currencyPrefix)} · Due: ${formatCurrency(bill.balanceDue, t.currencyPrefix)}` })}>
                            <FileText className="size-3.5" /> Bill PDF
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => setPdfTarget({ title: `Supplier Statement — ${bill.supplierName}`, url: `/api/purchases/suppliers/${encodeURIComponent(bill.supplierId)}/statement/pdf`, filename: `${sup?.accountNumber ?? 'supplier'}-statement`, supportsThermal: false, sharePhone: sup?.phone ?? undefined })}>
                            Statement
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableContainer>
      ) : (
        <TableContainer>
          <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
            <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-3 text-start">Voucher #</th>
                <th className="px-4 py-3 text-start">Supplier</th>
                <th className="px-4 py-3 text-start">Date</th>
                <th className="px-4 py-3 text-end">Cash / Bank</th>
                <th className="px-4 py-3 text-end">WHT</th>
                <th className="px-4 py-3 text-end">Total Settled</th>
                <th className="px-4 py-3 text-end">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.payments.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">No supplier payments recorded yet.</td></tr>
              ) : (
                data.payments.map((pay) => {
                  const sup = supById.get(pay.supplierId);

                  return (
                    <tr key={pay.id}>
                      <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">{pay.voucherNo}</td>
                      <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{pay.supplierName}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400">{pay.paymentDate}</td>
                      <td className="px-4 py-3 text-end font-mono-num">{formatCurrency(pay.cashAmount, t.currencyPrefix)}</td>
                      <td className="px-4 py-3 text-end font-mono-num text-zinc-500 dark:text-zinc-400">{pay.whtAmount > 0 ? formatCurrency(pay.whtAmount, '') : '—'}</td>
                      <td className="px-4 py-3 text-end font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">{formatCurrency(pay.totalSettled, t.currencyPrefix)}</td>
                      <td className="px-4 py-3 text-end">
                        <Button size="xs" variant="outline" onClick={() => setPdfTarget({ title: `Supplier Payment PDF — ${pay.voucherNo}`, url: `/api/purchases/payments/${encodeURIComponent(pay.id)}/pdf`, filename: pay.voucherNo, supportsThermal: true, sharePhone: sup?.phone ?? undefined, summary: `Supplier Payment ${pay.voucherNo} · ${pay.supplierName} · Settled: ${formatCurrency(pay.totalSettled, t.currencyPrefix)}` })}>
                          <FileText className="size-3.5" /> Payment PDF
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableContainer>
      )}

      <SupplierBillDrawer isOpen={isBillOpen} data={data} onClose={() => setIsBillOpen(false)} />
      <SupplierPaymentDrawer isOpen={isPayOpen} data={data} onClose={() => setIsPayOpen(false)} />
      <VoucherPdfModal
        isOpen={Boolean(pdfTarget)}
        title={pdfTarget?.title ?? 'Document PDF'}
        basePdfUrl={pdfTarget?.url ?? null}
        filename={pdfTarget?.filename ?? 'purchase-document'}
        supportsThermal={pdfTarget?.supportsThermal ?? true}
        sharePhone={pdfTarget?.sharePhone}
        shareSummary={pdfTarget?.summary}
        onClose={() => setPdfTarget(null)}
      />
    </div>
  );
}
