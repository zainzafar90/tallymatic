import { PAYMENT_MODES } from '@tezaccount/shared';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AsyncMultiSelect } from '../../components/ui/async-multi-select';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SalesReceiptsRegisterResponse } from './sales-activity.api';
import { paymentModeKey } from './sales-payment-modes';
import type { useSalesRegisterFilters } from './use-sales-register-filters';

interface SalesRegisterFiltersProps {
  filters: ReturnType<typeof useSalesRegisterFilters>;
  bankAccounts?: SalesReceiptsRegisterResponse['bankAccounts'];
}

export function SalesRegisterFilters({ filters, bankAccounts = [] }: SalesRegisterFiltersProps) {
  const { t } = useTranslation(['sales', 'common']);
  const { params, kind, sortBy, sortDir, handleSort } = filters;
  const receipts = kind === 'receipts';
  const orders = kind === 'orders';
  const typeOptions = [
    { value: 'all', label: t('invoices.filters.all') },
    { value: 'SI', label: t('invoices.filters.invoices') },
    { value: 'SC', label: t('invoices.filters.creditNotes') },
  ];
  const allStatuses = { value: 'all', label: t('invoices.filters.anyStatus') };
  const statuses = orders ? [
    allStatuses,
    { value: 'pending_approval', label: t('common:status.pending_approval') },
    { value: 'rejected', label: t('common:status.rejected') },
    { value: 'approved', label: t('common:status.approved') },
    { value: 'dispatched', label: t('common:status.dispatched') },
    { value: 'completed', label: t('common:status.completed') },
    { value: 'fulfilled', label: t('common:status.fulfilled') },
    { value: 'in_progress', label: t('common:status.in_progress') },
    { value: 'partially_dispatched', label: t('pipeline.partiallyDispatched') },
    { value: 'partially_invoiced', label: t('pipeline.partiallyInvoiced') },
    { value: 'cancelled', label: t('common:status.cancelled') },
  ] : [
    allStatuses,
    ...(kind === 'invoices' ? [
      { value: 'open', label: t('invoices.filters.unpaid') },
      { value: 'approved', label: t('common:status.approved') },
      { value: 'partially_paid', label: t('common:status.partially_paid') },
      { value: 'overdue', label: t('register.overdue') },
    ] : []),
    ...(receipts ? [
      { value: 'posted', label: t('common:status.posted') },
      { value: 'unallocated', label: t('register.unallocated') },
    ] : [{ value: 'paid', label: t('invoices.filters.settled') }]),
    { value: 'voided', label: t('common:status.voided') },
  ];
  const sorts = [
    { value: 'date', label: t('common:fields.date') },
    { value: receipts ? 'voucherNo' : 'number', label: t('register.number') },
    { value: 'reference', label: t('invoices.columns.docNo') },
    { value: 'customer', label: t('common:fields.customer') },
    { value: 'accountNumber', label: t('customers.columns.accountNo') },
    { value: 'status', label: t('common:fields.status') },
    { value: 'createdAt', label: t('register.createdAt') },
    ...(receipts ? [
      { value: 'paymentMode', label: t('register.mode') },
      { value: 'cashAmount', label: t('receipts.columns.received') },
      { value: 'whtAmount', label: t('receipts.columns.taxWithheld') },
      { value: 'totalSettled', label: t('receipts.columns.totalSettled') },
      { value: 'unallocated', label: t('register.unallocated') },
    ] : [
      { value: 'dueDate', label: t('common:fields.dueDate') },
      { value: 'total', label: t('common:fields.total') },
    ]),
    ...(!receipts && !orders ? [
      { value: 'docType', label: t('common:fields.type') },
      { value: 'subtotal', label: t('register.subtotal') },
      { value: 'discount', label: t('register.discount') },
      { value: 'tax', label: t('register.tax') },
      { value: 'balanceDue', label: t('invoices.columns.balanceDue') },
    ] : []),
  ];
  const searchKey = receipts ? 'receipts.searchPlaceholder' : 'invoices.searchPlaceholder';
  const Direction = sortDir === 'asc' ? ArrowUp : ArrowDown;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input
            value={filters.search} onChange={e => filters.setSearch(e.target.value)} maxLength={120}
            placeholder={t(orders ? 'pipeline.searchOrders' : searchKey)} hasLeadingIcon
          />
        </div>
        <div className="w-56">
          <AsyncMultiSelect
            ariaLabel={t('invoices.filters.customerPlaceholder')}
            entityType="customers"
            value={filters.customers}
            allLabel={t('invoices.filters.customerPlaceholder')}
            searchPlaceholder={t('invoices.filters.customerSearch')}
            countLabel={(count) => t('invoices.filters.customersCount', { count })}
            clearLabel={t('invoices.filters.allCustomers')}
            mapOption={(c) => ({ value: c.id, label: c.businessName, description: c.accountNumber })}
            onChange={filters.onCustomersChange}
          />
        </div>
        <div className="w-36">
          <DatePicker value={params.dateFrom ?? ''} placeholder={t('invoices.filters.dateFrom')} ariaLabel={t('invoices.filters.dateFrom')} onChange={filters.setFrom} />
        </div>
        <div className="w-36">
          <DatePicker value={params.dateTo ?? ''} placeholder={t('invoices.filters.dateTo')} ariaLabel={t('invoices.filters.dateTo')} onChange={filters.setTo} />
        </div>
        {filters.controls}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {kind === 'invoices' && typeOptions.map(({ value, label }) => (
          <Button key={value} size="xs" variant={(params.docType ?? 'all') === value ? 'dark' : 'outline'} onClick={() => filters.setType(value)}>
            {label}
          </Button>
        ))}
        {receipts && (
          <>
            <Select
              compact className="w-40" ariaLabel={t('register.mode')} value={params.paymentMode ?? 'all'} onChange={filters.setMode}
              options={[
                { value: 'all', label: t('register.anyMode') },
                ...PAYMENT_MODES.map(value => {
                  const key = paymentModeKey(value);

                  return { value, label: key ? t(key) : value };
                }),
              ]}
            />
            <Select
              compact className="w-52" ariaLabel={t('common:fields.account')} value={params.bankAccountId ?? ''} onChange={filters.setBank}
              options={[
                { value: '', label: t('register.anyAccount') },
                ...bankAccounts.map(a => ({ value: a.id, label: a.code + ' · ' + a.name })),
              ]}
            />
          </>
        )}
        <Select
          compact className="w-36" ariaLabel={t('common:fields.status')} options={statuses}
          value={params.statusFilter ?? params.documentStatus ?? 'all'} onChange={filters.onStatusChange}
        />
        {filters.hasFilters && (
          <Button type="button" size="xs" variant="ghost" onClick={filters.clear}>
            <X className="size-3.5" /> {t('invoices.filters.clear')}
          </Button>
        )}
        <div className="ms-auto flex items-center gap-1">
          <Select compact searchable={false} className="w-40" ariaLabel={t('register.sortBy')} options={sorts} value={sortBy} onChange={handleSort} />
          <Button
            type="button" size="xs" variant="outline" onClick={() => handleSort(sortBy)}
            aria-label={t(sortDir === 'asc' ? 'register.descending' : 'register.ascending')}
          >
            <Direction className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
