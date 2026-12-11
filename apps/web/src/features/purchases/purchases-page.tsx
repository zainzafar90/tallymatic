import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { nextSortState, type SortDir } from '../../components/ui/sortable-header';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { PurchaseBillsTable } from './purchase-bills-table';
import { PurchaseOrdersTable } from './purchase-orders-table';
import { PurchasePaymentsTable, type PurchasePdfTarget } from './purchase-payments-table';
import { PurchasesDrawers } from './purchases-drawers';
import { PurchasesFilterBar } from './purchases-filter-bar';
import { PurchasesPageHeader } from './purchases-page-header';
import { usePurchasesOverview } from './purchases.queries';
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
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [paymentMode, setPaymentMode] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortByParam] = useUrlParam('sortBy', 'date');
  const [rawSortDir, setSortDirParam] = useUrlParam('sortDir', 'desc');
  const sortDir: SortDir = rawSortDir === 'asc' ? 'asc' : 'desc';
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [isPoOpen, setIsPoOpen] = useState(false);
  const [isVcOpen, setIsVcOpen] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState<string | undefined>(initialSupplierId);
  const [pdfTarget, setPdfTarget] = useState<PurchasePdfTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const { data: session } = useSessionQuery();
  const debouncedSearch = useDebouncedValue(search, 180);
  const purchasesQuery = usePurchasesOverview({
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    slim: true,
    tab,
    q: debouncedSearch,
    statusFilter: tab === 'bills' && statusFilter !== 'all' ? statusFilter : undefined,
    paymentMode: tab === 'payments' && paymentMode !== 'all' ? paymentMode : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    sortBy: sortBy || undefined,
    sortDir,
  });
  const drawerPurchQuery = usePurchasesOverview(undefined, isPoOpen || isVcOpen || isPayOpen);

  useEffect(() => {
    setTab(initialTab);
    setPage(0);
  }, [initialTab, actionSeq]);

  useEffect(() => {
    setPage(0);
  }, [tab, debouncedSearch, statusFilter, paymentMode, dateFrom, dateTo, sortBy, sortDir]);

  function selectTab(next: PurchasesTab) {
    setTab(next);
    setPage(0);
    setSortByParam('date');
    setSortDirParam('desc');
  }

  function handleSort(key: string) {
    const next = nextSortState(sortBy, sortDir, key, key === 'supplier' ? 'asc' : 'desc');

    setSortByParam(next.sortBy);
    setSortDirParam(next.sortDir);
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

  return (
    <div className="space-y-4">
      <PurchasesPageHeader
        tab={tab}
        currencyPrefix={currencyPrefix}
        hideCost={hideCost}
        totalPayables={data.summary.totalPayables}
        openBills={data.summary.openBills}
        openOrders={data.summary.openOrders}
        canAddPo={canAddPo}
        canAddBill={canAddBill}
        canAddCredit={canAddCredit}
        canAddPayment={canAddPayment}
        onNewPo={() => setIsPoOpen(true)}
        onNewBill={() => onNavigate?.('new-supplier-bill')}
        onNewCredit={() => setIsVcOpen(true)}
        onPaySupplier={openPaymentDrawer}
      />

      <PurchasesFilterBar
        tab={tab} totals={totalByTab} search={search} statusFilter={statusFilter} paymentMode={paymentMode}
        dateFrom={dateFrom} dateTo={dateTo} onSelectTab={selectTab} onSearchChange={setSearch}
        onStatusFilterChange={setStatusFilter} onPaymentModeChange={setPaymentMode}
        onDateFromChange={setDateFrom} onDateToChange={setDateTo}
      />

      {tab === 'bills' && (
        <PurchaseBillsTable
          bills={data.bills} supById={supById} currencyPrefix={currencyPrefix} today={data.today}
          hideCost={hideCost} canVoid={canVoidBill} sortBy={sortBy} sortDir={sortDir}
          onSort={handleSort} onOpenPdf={setPdfTarget} onOpenVoid={setVoidTarget}
        />
      )}
      {tab === 'orders' && (
        <PurchaseOrdersTable
          orders={data.purchaseOrders} currencyPrefix={currencyPrefix} hideCost={hideCost}
          sortBy={sortBy} sortDir={sortDir} onSort={handleSort}
          onConvertToBill={canAddBill && onNavigate ? (po) => onNavigate('new-supplier-bill', { poId: po.id }) : undefined}
        />
      )}
      {tab === 'payments' && (
        <PurchasePaymentsTable
          payments={data.payments} supById={supById} currencyPrefix={currencyPrefix} today={data.today}
          hideCost={hideCost} canVoid={canVoidPayment} sortBy={sortBy} sortDir={sortDir}
          onSort={handleSort} onOpenPdf={setPdfTarget} onOpenVoid={setVoidTarget}
        />
      )}
      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalByTab[tab]} onPageChange={setPage} />

      <PurchasesDrawers
        drawerData={drawerPurchQuery.data} isPoOpen={isPoOpen} isVcOpen={isVcOpen} isPayOpen={isPayOpen}
        paySupplierId={paySupplierId} actionSeq={actionSeq} pdfTarget={pdfTarget} voidTarget={voidTarget}
        onClosePo={() => setIsPoOpen(false)} onCloseVc={() => setIsVcOpen(false)} onClosePay={() => setIsPayOpen(false)}
        onClosePdf={() => setPdfTarget(null)} onCloseVoid={() => setVoidTarget(null)}
      />
    </div>
  );
}
