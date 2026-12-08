import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { useDebouncedValue } from '../../app/use-debounced-value';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { Money } from '../../components/ui/money';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { BatchInvoiceDrawer } from './batch-invoice-drawer';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { CreditOffsetDrawer, type CreditOffsetTarget } from './receipt-allocate-drawer';
import { SalesCreditDrawer } from './sales-credit-drawer';
import { SalesInvoiceRowActions } from './sales-invoice-row-actions';
import { SalesInvoicesFilters } from './sales-invoices-filters';
import { SalesInvoicesHeaderActions } from './sales-invoices-header-actions';
import { useSalesRegister } from './sales-register.queries';

export interface SalesInvoicesPageProps {
  onNavigate: NavigateFn;
}

const PAGE_SIZE = 50;

export function SalesInvoicesPage({ onNavigate }: SalesInvoicesPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(0);
  const [typeFilter, setTypeFilter] = useState<'all' | 'SI' | 'SC'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'paid'>('all');
  const [printState, setPrintState] = useState<{ id: string; template: PrintTemplateKind } | null>(null);
  const [creditInvoiceId, setCreditInvoiceId] = useState<string | null>(null);
  const [offsetTarget, setOffsetTarget] = useState<CreditOffsetTarget | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);

  const debouncedSearch = useDebouncedValue(search, 180);
  const regQuery = useSalesRegister({
    limit: PAGE_SIZE, offset: page * PAGE_SIZE, q: debouncedSearch, slim: true,
    customerId: customerId || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    docType: typeFilter === 'all' ? undefined : typeFilter,
    statusFilter: statusFilter === 'all' ? undefined : statusFilter,
  });
  const offsetQuery = useSalesRegister(
    { customerId: offsetTarget?.customerId, docType: 'SI', statusFilter: 'open', slim: true },
    Boolean(offsetTarget)
  );
  const batchRegQuery = useSalesRegister(undefined, batchOpen);
  const smartQuery = useSmartSettings();

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, customerId, dateFrom, dateTo, typeFilter, statusFilter]);

  function clearFilters() {
    setSearch('');
    setCustomerId('');
    setDateFrom('');
    setDateTo('');
    setTypeFilter('all');
    setStatusFilter('all');
  }

  const defaultTpl = (smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const rows = regQuery.data?.invoices ?? [];
  const totalInvoices = regQuery.data?.totalInvoices ?? rows.length;

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title={t('invoices.loadFailed')} error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending && !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('invoices.loading')}</div>;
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
        title={t('invoices.title')}
        subtitle={t('invoices.subtitle', { count: totalInvoices, total: totalInvoices.toLocaleString(), unpaid: isolateLtr(formatDisplayCurrency(totalOpen, currencyPrefix)) })}
        actions={<SalesInvoicesHeaderActions onNavigate={onNavigate} onOpenBatch={() => setBatchOpen(true)} />}
      />

      <SalesInvoicesFilters
        search={search}
        customerId={customerId}
        dateFrom={dateFrom}
        dateTo={dateTo}
        typeFilter={typeFilter}
        statusFilter={statusFilter}
        onSearchChange={setSearch}
        onCustomerChange={setCustomerId}
        onDateFromChange={setDateFrom}
        onDateToChange={setDateTo}
        onTypeChange={setTypeFilter}
        onStatusChange={setStatusFilter}
        onClear={clearFilters}
      />

      <div className="overflow-x-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
        <table className="w-full text-start text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="px-4 py-3 text-start">{t('invoices.columns.dateNumber')}</th>
              <th className="px-3 py-3 text-start">{t('invoices.columns.docNo')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.customer')}</th>
              <th className="px-4 py-3 text-start">{t('invoices.columns.divisions')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.total')}</th>
              <th className="px-4 py-3 text-end">{t('invoices.columns.balanceDue')}</th>
              <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
              <th className="px-4 py-3 text-end">{t('common:fields.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  {t('invoices.empty')}
                </td>
              </tr>
            ) : (
              rows.map((inv) => {
                const displayStatus = inv.status !== 'voided' && inv.balanceDue <= 0 ? 'settled' : inv.status;

                return (
                  <tr key={inv.id} className={`hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%] ${inv.status === 'voided' ? 'opacity-55' : ''}`}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <Badge color={inv.docType === 'SC' ? 'amber' : 'zinc'} className="px-1.5 py-0 text-[10px]">
                          {inv.docType === 'SC' ? t('print.creditNote') : t('print.invoice')}
                        </Badge>
                        <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{inv.invoiceNumber}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        <DateText value={inv.invoiceDate} /> · {t('invoices.due')} <DateText value={inv.dueDate} />
                      </p>
                    </td>
                    <td className="max-w-[140px] truncate px-3 py-3 text-zinc-600 dark:text-zinc-300" title={inv.reference}>
                      {inv.reference || '—'}
                    </td>
                    <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{inv.customerName}</td>
                    <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400">{inv.divisions.join(', ') || t('common:status.general')}</td>
                    <td className="px-4 py-3 text-end"><Money amount={inv.total} prefix={currencyPrefix} className="text-zinc-950 dark:text-white" /></td>
                    <td className="px-4 py-3 text-end"><Money amount={inv.balanceDue} prefix={currencyPrefix} mode="signed" /></td>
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
                      onPrint={(tpl) => setPrintState({ id: inv.id, template: tpl })}
                      onRecordReceipt={() => onNavigate('record-receipt', { customerId: inv.customerId, invoiceId: inv.id })}
                      onDuplicate={() => onNavigate('new-invoice', { invoiceId: inv.id })}
                      onIssueCredit={() => setCreditInvoiceId(inv.id)}
                      onOffsetCredit={() =>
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
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <PaginationBar page={page} pageSize={PAGE_SIZE} total={totalInvoices} onPageChange={setPage} />

      <InvoicePrintModal invoiceId={printState?.id ?? null} initialTemplate={printState?.template ?? defaultTpl} onClose={() => setPrintState(null)} />
      <SalesCreditDrawer key={creditInvoiceId ?? 'sc-drawer'} invoiceId={creditInvoiceId} onClose={() => setCreditInvoiceId(null)} onPosted={(creditId) => setPrintState({ id: creditId, template: defaultTpl })} />
      {batchOpen && batchRegQuery.data && <BatchInvoiceDrawer isOpen data={batchRegQuery.data} onClose={() => setBatchOpen(false)} />}
      <CreditOffsetDrawer key={offsetTarget?.creditId ?? 'co-drawer'} target={offsetTarget} openInvoices={customerOpenForOffset} currencyPrefix={currencyPrefix} onClose={() => setOffsetTarget(null)} />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-si'} target={voidTarget} onClose={() => setVoidTarget(null)} />
    </div>
  );
}
