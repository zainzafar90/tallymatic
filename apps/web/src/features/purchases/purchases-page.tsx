import { useEffect, useState } from 'react';
import { Ban, Banknote, ClipboardList, FilePlus2, FileText, RotateCcw } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { PurchaseOrderDrawer } from './purchase-order-drawer';
import { PurchaseOrdersTable } from './purchase-orders-table';
import { PurchasePaymentsTable, type PurchasePdfTarget } from './purchase-payments-table';
import { usePurchasesOverview } from './purchases.queries';
import { SupplierCreditDrawer } from './supplier-credit-drawer';
import { SupplierPaymentDrawer } from './supplier-payment-drawer';

export interface PurchasesPageProps {
  onNavigate?: NavigateFn;
  initialAction?: NavActionValue;
  initialSupplierId?: string;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;

export function PurchasesPage({ onNavigate, initialAction, initialSupplierId, actionSeq, onConsumeAction }: PurchasesPageProps) {
  const [tab, setTab] = useState<'bills' | 'orders' | 'payments'>('bills');
  const [page, setPage] = useState(0);
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [isPoOpen, setIsPoOpen] = useState(false);
  const [isVcOpen, setIsVcOpen] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState<string | undefined>(initialSupplierId);
  const [pdfTarget, setPdfTarget] = useState<PurchasePdfTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  const { t } = useLocale();
  const purchasesQuery = usePurchasesOverview({ limit: PAGE_SIZE, offset: page * PAGE_SIZE, slim: true });
  const drawerPurchQuery = usePurchasesOverview(undefined, isPoOpen || isVcOpen || isPayOpen);

  function selectTab(next: 'bills' | 'orders' | 'payments') {
    setTab(next);
    setPage(0);
  }

  useEffect(() => {
    if (initialAction === 'pay') {
      setPaySupplierId(initialSupplierId);
      setIsPayOpen(true);
      onConsumeAction?.();
    } else if (initialAction === 'new') {
      onConsumeAction?.();
      onNavigate?.('new-supplier-bill');
    } else if (initialAction === 'credit') {
      setIsVcOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, initialSupplierId, actionSeq, onConsumeAction, onNavigate]);

  if (purchasesQuery.isPending && !purchasesQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading purchases &amp; payables...</div>;
  }

  if (purchasesQuery.isError || !purchasesQuery.data) {
    return (
      <QueryErrorState title="Failed to load supplier payables" error={purchasesQuery.error} onRetry={() => void purchasesQuery.refetch()} />
    );
  }

  const data = purchasesQuery.data;
  const supById = new Map(data.suppliers.map((s) => [s.id, s]));
  const totalByTab = {
    bills: data.totalBills ?? data.bills.length,
    orders: data.totalOrders ?? data.purchaseOrders.length,
    payments: data.totalPayments ?? data.payments.length,
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Purchases & Supplier Bills"
        subtitle="Manage purchase orders, supplier bills, purchase returns, PDFs, and supplier payments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => setIsPoOpen(true)}>
              <ClipboardList className="size-3.5" /> New Order
            </Button>
            <Button size="xs" variant="outline" onClick={() => setIsVcOpen(true)}>
              <RotateCcw className="size-3.5" /> Purchase Return
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setPaySupplierId(undefined);
                setIsPayOpen(true);
              }}
            >
              <Banknote className="size-3.5" /> Pay Supplier
            </Button>
            <Button size="xs" variant="primary" onClick={() => onNavigate?.('new-supplier-bill')}>
              <FilePlus2 className="size-3.5" /> New Supplier Bill
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-4">
          <p className="text-xs font-medium text-rose-700 dark:text-rose-300">Money to Pay (Suppliers)</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-rose-600 dark:text-rose-400">{formatCurrency(data.summary.totalPayables, t.currencyPrefix)}</p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Paid to Suppliers</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">{formatCurrency(data.summary.totalPaid, t.currencyPrefix)}</p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Unpaid Supplier Bills</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">{data.summary.openBills}</p>
        </div>
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Open Purchase Orders</p>
          <p className="mt-1 font-mono-num text-xl font-bold text-zinc-950 dark:text-white">{data.summary.openOrders}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant={tab === 'bills' ? 'dark' : 'outline'} onClick={() => selectTab('bills')}>Supplier Bills ({totalByTab.bills})</Button>
        <Button size="xs" variant={tab === 'orders' ? 'dark' : 'outline'} onClick={() => selectTab('orders')}>Purchase Orders ({totalByTab.orders})</Button>
        <Button size="xs" variant={tab === 'payments' ? 'dark' : 'outline'} onClick={() => selectTab('payments')}>Supplier Payments ({totalByTab.payments})</Button>
      </div>

      {tab === 'bills' && (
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
                <th className="px-4 py-3 text-end">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.bills.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">No supplier bills posted yet.</td></tr>
              ) : (
                data.bills.map((bill) => {
                  const sup = supById.get(bill.supplierId);

                  return (
                    <tr key={bill.id} className={bill.status === 'voided' ? 'opacity-55' : ''}>
                      <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">{bill.billNumber}</td>
                      <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{bill.supplierName}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={bill.billDate} /></td>
                      <td className="px-4 py-3 text-end font-mono-num">{formatCurrency(bill.total, t.currencyPrefix)}</td>
                      <td className="px-4 py-3 text-end font-mono-num font-semibold text-rose-600 dark:text-rose-400">{formatCurrency(bill.balanceDue, t.currencyPrefix)}</td>
                      <td className="px-4 py-3"><StatusBadge status={bill.status} /></td>
                      <td className="px-4 py-3 text-end">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="xs" variant="outline" onClick={() => setPdfTarget({ title: `Supplier Bill PDF — ${bill.billNumber}`, url: `/api/purchases/bills/${encodeURIComponent(bill.id)}/pdf`, filename: bill.billNumber, supportsThermal: true, sharePhone: sup?.phone ?? undefined, summary: `Supplier Bill ${bill.billNumber} · ${bill.supplierName} · Total: ${formatCurrency(bill.total, t.currencyPrefix)} · Due: ${formatCurrency(bill.balanceDue, t.currencyPrefix)}` })}>
                            <FileText className="size-3.5" /> Bill PDF
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => setPdfTarget({ title: `Supplier Statement — ${bill.supplierName}`, url: `/api/purchases/suppliers/${encodeURIComponent(bill.supplierId)}/statement/pdf`, filename: `${sup?.accountNumber ?? 'supplier'}-statement`, supportsThermal: false, sharePhone: sup?.phone ?? undefined })}>
                            Statement
                          </Button>
                          {bill.docType === 'VI' && bill.status === 'approved' && bill.paid === 0 && (
                            <Button size="xs" variant="dangerOutline" onClick={() => setVoidTarget({ title: `Void Bill ${bill.billNumber}`, endpoint: `/api/purchases/bills/${encodeURIComponent(bill.id)}/void`, voucherNo: bill.billNumber, defaultDate: data.today })}>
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
        </TableContainer>
      )}
      {tab === 'orders' && (
        <PurchaseOrdersTable
          orders={data.purchaseOrders}
          currencyPrefix={t.currencyPrefix}
          onConvertToBill={onNavigate ? (po) => onNavigate('new-supplier-bill', { poId: po.id }) : undefined}
        />
      )}
      {tab === 'payments' && <PurchasePaymentsTable payments={data.payments} supById={supById} currencyPrefix={t.currencyPrefix} today={data.today} onOpenPdf={setPdfTarget} onOpenVoid={setVoidTarget} />}
      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalByTab[tab]} onPageChange={setPage} />

      {isPoOpen && drawerPurchQuery.data && <PurchaseOrderDrawer key="po-drawer" isOpen data={drawerPurchQuery.data} onClose={() => setIsPoOpen(false)} />}
      {isVcOpen && drawerPurchQuery.data && <SupplierCreditDrawer key="vc-drawer" isOpen data={drawerPurchQuery.data} onClose={() => setIsVcOpen(false)} />}
      {isPayOpen && drawerPurchQuery.data && <SupplierPaymentDrawer key={`pay-${paySupplierId ?? 'default'}-${actionSeq ?? 0}`} isOpen data={drawerPurchQuery.data} initialSupplierId={paySupplierId} onClose={() => setIsPayOpen(false)} />}
      <VoucherPdfModal
        isOpen={Boolean(pdfTarget)} title={pdfTarget?.title ?? 'Document PDF'} basePdfUrl={pdfTarget?.url ?? null}
        filename={pdfTarget?.filename ?? 'purchase-document'} supportsThermal={pdfTarget?.supportsThermal ?? true}
        sharePhone={pdfTarget?.sharePhone} shareSummary={pdfTarget?.summary} onClose={() => setPdfTarget(null)}
      />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-purch'} target={voidTarget} onClose={() => setVoidTarget(null)} />
    </div>
  );
}
