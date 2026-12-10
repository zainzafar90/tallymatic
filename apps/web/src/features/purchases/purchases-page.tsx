import { useEffect, useState } from 'react';
import { Banknote, ClipboardList, FilePlus2, RotateCcw } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { PurchaseBillsTable } from './purchase-bills-table';
import { PurchaseOrderDrawer } from './purchase-order-drawer';
import { PurchaseOrdersTable } from './purchase-orders-table';
import { PurchasePaymentsTable, type PurchasePdfTarget } from './purchase-payments-table';
import { usePurchasesOverview } from './purchases.queries';
import { SupplierCreditDrawer } from './supplier-credit-drawer';
import { SupplierPaymentDrawer } from './supplier-payment-drawer';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';

export type PurchasesTab = 'bills' | 'orders' | 'payments';

export interface PurchasesPageProps {
  onNavigate?: NavigateFn;
  initialTab?: PurchasesTab;
  initialAction?: NavActionValue;
  initialSupplierId?: string;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;
const TAB_TITLES: Record<PurchasesTab, ParseKeys<'purchases'>> = {
  orders: 'page.titles.orders',
  bills: 'page.titles.bills',
  payments: 'page.titles.payments',
};
const PRIMARY_LABELS: Record<PurchasesTab, ParseKeys<'purchases'>> = {
  orders: 'actions.newPurchaseOrder',
  bills: 'actions.newSupplierBill',
  payments: 'actions.paySupplier',
};

export function PurchasesPage({
  onNavigate,
  initialTab = 'bills',
  initialAction,
  initialSupplierId,
  actionSeq,
  onConsumeAction,
}: PurchasesPageProps) {
  const [tab, setTab] = useState<PurchasesTab>(initialTab);
  const [page, setPage] = useState(0);
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [isPoOpen, setIsPoOpen] = useState(false);
  const [isVcOpen, setIsVcOpen] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState<string | undefined>(initialSupplierId);
  const [pdfTarget, setPdfTarget] = useState<PurchasePdfTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const { data: session } = useSessionQuery();
  const purchasesQuery = usePurchasesOverview({ limit: PAGE_SIZE, offset: page * PAGE_SIZE, slim: true });
  const drawerPurchQuery = usePurchasesOverview(undefined, isPoOpen || isVcOpen || isPayOpen);

  useEffect(() => {
    setTab(initialTab);
    setPage(0);
  }, [initialTab, actionSeq]);

  function selectTab(next: PurchasesTab) {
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
    return <PageSkeleton variant="table" label={t('page.loading')} />;
  }

  if (purchasesQuery.isError || !purchasesQuery.data) {
    return (
      <QueryErrorState title={t('page.loadFailed')} error={purchasesQuery.error} onRetry={() => void purchasesQuery.refetch()} />
    );
  }

  const data = purchasesQuery.data;
  const hideCost = Boolean(data.hideCostAndMargin);
  const canAddPo = !hideCost && hasSessionPermission(session, 'purchase_orders', 'add');
  const canAddBill = !hideCost && hasSessionPermission(session, 'supplier_bills', 'add');
  const canVoidBill = !hideCost && hasSessionPermission(session, 'supplier_bills', 'void');
  const canAddCredit = !hideCost && hasSessionPermission(session, 'supplier_credits', 'add');
  const canAddPayment = !hideCost && hasSessionPermission(session, 'supplier_payments', 'add');
  const canVoidPayment = !hideCost && hasSessionPermission(session, 'supplier_payments', 'void');
  const canPrimary = (tab === 'orders' && canAddPo) || (tab === 'payments' && canAddPayment) || (tab === 'bills' && canAddBill);
  const supById = new Map(data.suppliers.map((s) => [s.id, s]));
  const totalByTab = {
    orders: data.totalOrders ?? data.purchaseOrders.length,
    bills: data.totalBills ?? data.bills.length,
    payments: data.totalPayments ?? data.payments.length,
  };

  function openPaymentDrawer() {
    setPaySupplierId(undefined);
    setIsPayOpen(true);
  }

  function handlePrimaryAction() {
    if (tab === 'orders') {
      setIsPoOpen(true);
    } else if (tab === 'payments') {
      openPaymentDrawer();
    } else {
      onNavigate?.('new-supplier-bill');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{t(TAB_TITLES[tab])}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {t('page.payable')} <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">{hideCost ? 'Hidden' : formatDisplayCurrency(data.summary.totalPayables, currencyPrefix)}</span>
            {' · '}
            {t('page.unpaidBills', { count: data.summary.openBills })} · {t('page.openOrders', { count: data.summary.openOrders })}
          </p>
        </div>

        {(canAddPo || canAddBill || canAddCredit || canAddPayment) && (
          <div className="flex items-center gap-2">
            <ActionMenu
              label={t('page.more')}
              items={[
                ...(canAddPo ? [{ label: t('actions.newPurchaseOrder'), icon: <ClipboardList className="size-3.5 text-zinc-400" />, onClick: () => setIsPoOpen(true) }] : []),
                ...(canAddBill ? [{ label: t('actions.newSupplierBill'), icon: <FilePlus2 className="size-3.5 text-zinc-400" />, onClick: () => onNavigate?.('new-supplier-bill') }] : []),
                ...(canAddCredit ? [{ label: t('actions.purchaseReturn'), icon: <RotateCcw className="size-3.5 text-zinc-400" />, onClick: () => setIsVcOpen(true) }] : []),
                ...(canAddPayment ? [{ label: t('actions.paySupplier'), icon: <Banknote className="size-3.5 text-zinc-400" />, onClick: openPaymentDrawer }] : []),
              ]}
            />
            {canPrimary && (
              <Button size="sm" variant="primary" onClick={handlePrimaryAction}>
                <FilePlus2 className="size-3.5" /> {t(PRIMARY_LABELS[tab])}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant={tab === 'orders' ? 'dark' : 'outline'} onClick={() => selectTab('orders')}>{t('page.tabs.orders', { total: totalByTab.orders })}</Button>
        <Button size="xs" variant={tab === 'bills' ? 'dark' : 'outline'} onClick={() => selectTab('bills')}>{t('page.tabs.bills', { total: totalByTab.bills })}</Button>
        <Button size="xs" variant={tab === 'payments' ? 'dark' : 'outline'} onClick={() => selectTab('payments')}>{t('page.tabs.payments', { total: totalByTab.payments })}</Button>
      </div>

      {tab === 'bills' && (
        <PurchaseBillsTable
          bills={data.bills}
          supById={supById}
          currencyPrefix={currencyPrefix}
          today={data.today}
          hideCost={hideCost}
          canVoid={canVoidBill}
          onOpenPdf={setPdfTarget}
          onOpenVoid={setVoidTarget}
        />
      )}
      {tab === 'orders' && (
        <PurchaseOrdersTable
          orders={data.purchaseOrders}
          currencyPrefix={currencyPrefix}
          hideCost={hideCost}
          onConvertToBill={canAddBill && onNavigate ? (po) => onNavigate('new-supplier-bill', { poId: po.id }) : undefined}
        />
      )}
      {tab === 'payments' && <PurchasePaymentsTable payments={data.payments} supById={supById} currencyPrefix={currencyPrefix} today={data.today} hideCost={hideCost} canVoid={canVoidPayment} onOpenPdf={setPdfTarget} onOpenVoid={setVoidTarget} />}
      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalByTab[tab]} onPageChange={setPage} />

      {isPoOpen && drawerPurchQuery.data && <PurchaseOrderDrawer key="po-drawer" isOpen data={drawerPurchQuery.data} onClose={() => setIsPoOpen(false)} />}
      {isVcOpen && drawerPurchQuery.data && <SupplierCreditDrawer key="vc-drawer" isOpen data={drawerPurchQuery.data} onClose={() => setIsVcOpen(false)} />}
      {isPayOpen && drawerPurchQuery.data && <SupplierPaymentDrawer key={`pay-${paySupplierId ?? 'default'}-${actionSeq ?? 0}`} isOpen data={drawerPurchQuery.data} initialSupplierId={paySupplierId} onClose={() => setIsPayOpen(false)} />}
      <VoucherPdfModal
        isOpen={Boolean(pdfTarget)} title={pdfTarget?.title ?? t('page.documentPdf')} basePdfUrl={pdfTarget?.url ?? null}
        filename={pdfTarget?.filename ?? 'purchase-document'} supportsThermal={pdfTarget?.supportsThermal ?? true}
        sharePhone={pdfTarget?.sharePhone} shareSummary={pdfTarget?.summary} onClose={() => setPdfTarget(null)}
      />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-purch'} target={voidTarget} onClose={() => setVoidTarget(null)} />
    </div>
  );
}
