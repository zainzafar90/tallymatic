import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import type { NavActionValue } from '../../app/nav-params';
import { useUrlParam } from '../../app/url-state';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { nextSortState, type SortDir } from '../../components/ui/sortable-header';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { ReceivePaymentDrawer } from '../khata/receive-payment-drawer';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { BatchInvoiceDrawer } from './batch-invoice-drawer';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { QuickReturnDrawer } from './quick-return/quick-return-drawer';
import { CreditOffsetDrawer, type CreditOffsetTarget } from './receipt-allocate-drawer';
import { SalesCreditDrawer } from './sales-credit-drawer';
import { SalesInvoicesFilters } from './sales-invoices-filters';
import { SalesInvoicesHeaderActions } from './sales-invoices-header-actions';
import { SalesInvoicesTable } from './sales-invoices-table';
import { useSalesRegister } from './sales-register.queries';
import type { SelectOption } from '../../components/ui/select';

export interface SalesInvoicesPageProps {
  onNavigate: NavigateFn;
  returnsMode?: boolean;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const PAGE_SIZE = 50;

export function SalesInvoicesPage({
  onNavigate,
  returnsMode = false,
  initialAction,
  actionSeq,
  onConsumeAction,
}: SalesInvoicesPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const [search, setSearch] = useState('');
  const [customers, setCustomers] = useState<SelectOption[]>([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(0);
  const [typeFilter, setTypeFilter] = useState<'all' | 'SI' | 'SC'>(returnsMode ? 'SC' : 'all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [sortBy, setSortByParam] = useUrlParam('sortBy', 'date');
  const [rawSortDir, setSortDirParam] = useUrlParam('sortDir', 'desc');
  const sortDir: SortDir = rawSortDir === 'asc' ? 'asc' : 'desc';
  const [printState, setPrintState] = useState<{ id: string; template: PrintTemplateKind } | null>(null);
  const [creditInvoiceId, setCreditInvoiceId] = useState<string | null>(null);
  const [quickReturnTarget, setQuickReturnTarget] = useState<{ customerId?: string; invoiceId?: string } | null>(null);
  const [offsetTarget, setOffsetTarget] = useState<CreditOffsetTarget | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<{ customerId: string; invoiceId: string } | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  useEffect(() => {
    if (initialAction === 'credit') {
      setQuickReturnTarget({});
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  const debouncedSearch = useDebouncedValue(search, 180);
  const regQuery = useSalesRegister({
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    q: debouncedSearch,
    slim: true,
    customerIds: customers.map((c) => c.value),
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    docType: typeFilter === 'all' ? undefined : typeFilter,
    statusFilter: statusFilter === 'all' ? undefined : statusFilter,
    sortBy: sortBy || undefined,
    sortDir,
  });
  const offsetQuery = useSalesRegister(
    { customerId: offsetTarget?.customerId, docType: 'SI', statusFilter: 'open', slim: true },
    Boolean(offsetTarget)
  );
  const batchRegQuery = useSalesRegister(undefined, batchOpen);
  const smartQuery = useSmartSettings();

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, customers, dateFrom, dateTo, typeFilter, statusFilter, sortBy, sortDir]);

  function handleSort(key: string) {
    const next = nextSortState(sortBy, sortDir, key, key === 'customer' ? 'asc' : 'desc');

    setSortByParam(next.sortBy);
    setSortDirParam(next.sortDir);
  }

  function clearFilters() {
    setSearch('');
    setCustomers([]);
    setDateFrom('');
    setDateTo('');
    setTypeFilter(returnsMode ? 'SC' : 'all');
    setStatusFilter('all');
  }

  const defaultTpl = (smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const rows = regQuery.data?.invoices ?? [];
  const totalInvoices = regQuery.data?.totalInvoices ?? rows.length;

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title={t('invoices.loadFailed')} error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending && !regQuery.data) {
    return <PageSkeleton variant="table" label={t('invoices.loading')} />;
  }

  const totalOpen = rows.reduce(
    (acc, r) => acc + (r.docType === 'SI' && (r.status === 'approved' || r.status === 'partially_paid') ? r.balanceDue : 0),
    0
  );
  const customerOpenForOffset =
    offsetTarget && !offsetQuery.isPending
      ? (offsetQuery.data?.invoices ?? []).filter((r) => r.customerId === offsetTarget.customerId)
      : [];

  return (
    <div className="space-y-5">
      <SectionHeader
        title={returnsMode ? t('returnsPage.title') : t('invoices.title')}
        subtitle={t('invoices.subtitle', { count: totalInvoices, total: totalInvoices.toLocaleString(), unpaid: isolateLtr(formatDisplayCurrency(totalOpen, currencyPrefix)) })}
        actions={<SalesInvoicesHeaderActions returnsMode={returnsMode} onNavigate={onNavigate} onOpenBatch={() => setBatchOpen(true)} onOpenQuickReturn={() => setQuickReturnTarget({})} />}
      />

      <SalesInvoicesFilters
        search={search}
        customers={customers}
        dateFrom={dateFrom}
        dateTo={dateTo}
        typeFilter={typeFilter}
        statusFilter={statusFilter}
        onSearchChange={setSearch}
        onCustomersChange={setCustomers}
        onDateFromChange={setDateFrom}
        onDateToChange={setDateTo}
        onTypeChange={setTypeFilter}
        onStatusChange={setStatusFilter}
        onClear={clearFilters}
      />

      <SalesInvoicesTable
        rows={rows}
        sortBy={sortBy}
        sortDir={sortDir}
        onSort={handleSort}
        currencyPrefix={currencyPrefix}
        defaultTpl={defaultTpl}
        onPrint={(id, tpl) => setPrintState({ id, template: tpl })}
        onRecordReceipt={(custId, invId) => setReceiptTarget({ customerId: custId, invoiceId: invId })}
        onDuplicate={(invId) => onNavigate('new-invoice', { invoiceId: invId })}
        onQuickReturn={(custId, invId) => setQuickReturnTarget({ customerId: custId, invoiceId: invId })}
        onIssueCredit={(invId) => setCreditInvoiceId(invId)}
        onOffsetCredit={(inv) =>
          setOffsetTarget({
            creditId: inv.id,
            creditNumber: inv.invoiceNumber,
            customerId: inv.customerId,
            customerName: inv.customerName,
            availableCredit: Math.max(0, inv.total - inv.credited),
            defaultDate: inv.invoiceDate,
          })
        }
        onVoid={setVoidTarget}
      />

      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalInvoices} onPageChange={setPage} />

      <InvoicePrintModal invoiceId={printState?.id ?? null} initialTemplate={printState?.template ?? defaultTpl} onClose={() => setPrintState(null)} />
      <QuickReturnDrawer
        key={`${quickReturnTarget?.customerId ?? ''}-${quickReturnTarget?.invoiceId ?? ''}-${quickReturnTarget ? 'open' : 'closed'}`}
        isOpen={Boolean(quickReturnTarget)}
        initialCustomerId={quickReturnTarget?.customerId}
        initialInvoiceId={quickReturnTarget?.invoiceId}
        onClose={() => setQuickReturnTarget(null)}
        onPostedCredit={(creditId) => setPrintState({ id: creditId, template: defaultTpl })}
      />
      <SalesCreditDrawer key={creditInvoiceId ?? 'sc-drawer'} invoiceId={creditInvoiceId} onClose={() => setCreditInvoiceId(null)} onPosted={(creditId) => setPrintState({ id: creditId, template: defaultTpl })} />
      {batchOpen && batchRegQuery.data && <BatchInvoiceDrawer isOpen data={batchRegQuery.data} onClose={() => setBatchOpen(false)} />}
      <ReceivePaymentDrawer
        key={`${receiptTarget?.customerId ?? ''}-${receiptTarget?.invoiceId ?? ''}`}
        partyId={receiptTarget?.customerId}
        invoiceId={receiptTarget?.invoiceId}
        open={Boolean(receiptTarget)}
        onClose={() => setReceiptTarget(null)}
      />
      <CreditOffsetDrawer key={offsetTarget?.creditId ?? 'co-drawer'} target={offsetTarget} openInvoices={customerOpenForOffset} currencyPrefix={currencyPrefix} onClose={() => setOffsetTarget(null)} />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-si'} target={voidTarget} onClose={() => setVoidTarget(null)} />
    </div>
  );
}
