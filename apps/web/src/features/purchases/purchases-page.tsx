import { useEffect, useState } from 'react';
import { PAYMENT_MODES, PURCHASE_REGISTER_OPTIONS } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { parseIsoDate } from '../../components/ui/date-picker-utils';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { useRegisterRanges } from '../../components/ui/register-ranges';
import { nextSortState, type SortDir } from '../../components/ui/sortable-header';
import type { VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { PurchaseBillsTable } from './purchase-bills-table';
import { PurchaseOrdersTable } from './purchase-orders-table';
import { PurchasePaymentsTable, type PurchasePdfTarget } from './purchase-payments-table';
import { PurchasesDrawers } from './purchases-drawers';
import { PurchasesFilterBar } from './purchases-filter-bar';
import { PurchasesPageHeader } from './purchases-page-header';
import { usePurchasesOverview } from './purchases.queries';
import { canViewPurchaseAmounts, hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';

export type PurchasesTab = 'bills' | 'orders' | 'payments';

export interface PurchasesPageProps {
  onNavigate: NavigateFn;
  initialTab?: PurchasesTab;
  initialAction?: NavActionValue;
  initialSupplierId?: string;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TAB_SECTION = {
  bills: 'purchases',
  orders: 'purchase-orders',
  payments: 'purchase-payments',
} as const;

export function PurchasesPage({
  onNavigate,
  initialTab: tab = 'bills',
  initialAction,
  initialSupplierId,
  actionSeq,
  onConsumeAction,
}: PurchasesPageProps) {
  const list = useUrlPagedList('', 50);
  const [rawStatus, setStatusFilter] = useUrlParam('statusFilter', 'all');
  const [rawMode, setPaymentMode] = useUrlParam('paymentMode', 'all');
  const [rawFilter, setFilter] = useUrlParam(tab === 'bills' ? 'billType' : 'purchaseStatus', 'all');
  const filter = PURCHASE_REGISTER_OPTIONS[tab].find(value => value === rawFilter);
  const [supplier, setSupplier] = useUrlParam('supplierId', '');
  const [bank, setBank] = useUrlParam('bankAccountId', '');
  const [rawFrom, setDateFrom] = useUrlParam('fromDate', '');
  const [rawTo, setDateTo] = useUrlParam('toDate', '');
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
  const statusFilter = rawStatus === 'open' || rawStatus === 'paid' ? rawStatus : 'all';
  const paymentMode = PAYMENT_MODES.find(mode => mode === rawMode) ?? 'all';
  const canFilterCost = canViewPurchaseAmounts(session);
  const ranges = useRegisterRanges({
    documents: tab === 'orders' ? 'numbers' : true, amount: canFilterCost,
    balance: canFilterCost && (tab === 'payments' ? 'unallocated' : tab === 'bills'), resetPage: () => list.setPage(0),
  });
  const supplierId = uuid.test(supplier) && hasSessionPermission(session, 'suppliers', 'view') ? supplier : undefined;
  const bankAccountId = tab === 'payments' && uuid.test(bank) ? bank : undefined;
  const dateFrom = rawFrom.length === 10 && parseIsoDate(rawFrom) ? rawFrom : '';
  const dateTo = rawTo.length === 10 && parseIsoDate(rawTo) ? rawTo : '';
  const purchasesQuery = usePurchasesOverview({
    ...list.params,
    ...ranges.params, supplierId, bankAccountId, registerOnly: true, slim: true,
    tab, filter,
    statusFilter: tab === 'bills' && statusFilter !== 'all' ? statusFilter : undefined,
    paymentMode: tab === 'payments' && paymentMode !== 'all' ? paymentMode : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    sortBy: sortBy || undefined,
    sortDir,
  });
  const drawerPurchQuery = usePurchasesOverview(undefined, isPoOpen || isVcOpen || isPayOpen);

  const resetPage = (setFilter: (value: string) => void) => (value: string) => {
    setFilter(value);
    list.setPage(0);
  };

  function selectTab(next: PurchasesTab) {
    if (next !== tab) {
      onNavigate(TAB_SECTION[next], { q: list.search, fromDate: dateFrom, toDate: dateTo });
    }
  }

  function handleSort(key: string) {
    const next = nextSortState(sortBy, sortDir, key, key === 'supplier' ? 'asc' : 'desc');

    setSortByParam(next.sortBy);
    setSortDirParam(next.sortDir);
    list.setPage(0);
  }

  useEffect(() => {
    if (initialAction === 'pay') {
      setPaySupplierId(initialSupplierId);
      setIsPayOpen(true);
      onConsumeAction?.();
    } else if (initialAction === 'new') {
      onConsumeAction?.();
      onNavigate('new-supplier-bill');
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
  const hideCost = !canFilterCost || Boolean(data.hideCostAndMargin);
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
        summary={data.summary}
        canAddPo={canAddPo}
        canAddBill={canAddBill}
        canAddCredit={canAddCredit}
        canAddPayment={canAddPayment}
        onNewPo={() => setIsPoOpen(true)}
        onNewBill={() => onNavigate('new-supplier-bill')}
        onNewCredit={() => setIsVcOpen(true)}
        onPaySupplier={openPaymentDrawer}
      />

      <PurchasesFilterBar
        tab={tab} totals={totalByTab} search={list.search} statusFilter={statusFilter} paymentMode={paymentMode}
        filter={filter} onFilterChange={resetPage(setFilter)}
        dateFrom={dateFrom} dateTo={dateTo} onSelectTab={selectTab} onSearchChange={list.setSearch}
        onStatusFilterChange={resetPage(setStatusFilter)} onPaymentModeChange={resetPage(setPaymentMode)}
        onDateFromChange={resetPage(setDateFrom)} onDateToChange={resetPage(setDateTo)}
        supplierId={supplierId} suppliers={data.suppliers} canFilterSupplier={hasSessionPermission(session, 'suppliers', 'view')}
        bankAccountId={bankAccountId} bankAccounts={data.bankAccounts} ranges={ranges.controls}
        onSupplierChange={resetPage(setSupplier)} onBankChange={resetPage(setBank)}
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
          onConvertToBill={canAddBill ? (po) => onNavigate('new-supplier-bill', { poId: po.id }) : undefined}
        />
      )}
      {tab === 'payments' && (
        <PurchasePaymentsTable
          payments={data.payments} supById={supById} currencyPrefix={currencyPrefix} today={data.today}
          hideCost={hideCost} canVoid={canVoidPayment} sortBy={sortBy} sortDir={sortDir}
          onSort={handleSort} onOpenPdf={setPdfTarget} onOpenVoid={setVoidTarget}
        />
      )}
      <PaginationBar page={list.page} pageSize={list.pageSize} total={totalByTab[tab]} onPageChange={list.setPage} />

      <PurchasesDrawers
        drawerData={drawerPurchQuery.data} isPoOpen={isPoOpen} isVcOpen={isVcOpen} isPayOpen={isPayOpen}
        paySupplierId={paySupplierId} actionSeq={actionSeq} pdfTarget={hideCost && pdfTarget?.documentType !== 'GRNVI' ? null : pdfTarget} voidTarget={voidTarget}
        onClosePo={() => setIsPoOpen(false)} onCloseVc={() => setIsVcOpen(false)} onClosePay={() => setIsPayOpen(false)}
        onClosePdf={() => setPdfTarget(null)} onCloseVoid={() => setVoidTarget(null)}
      />
    </div>
  );
}
