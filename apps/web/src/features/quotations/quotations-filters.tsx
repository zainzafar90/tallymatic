import { Search, X } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { AsyncMultiSelect } from '../../components/ui/async-multi-select';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import type { useQuotationFilters } from './use-quotation-filters';

type SalesKey = ParseKeys<'sales'>;
type QuotationStatusFilter = 'all' | 'pending_approval' | 'awaiting_acceptance' | 'accepted' | 'review_rejected' | 'customer_declined' | 'in_progress' | 'invoiced' | 'ordered' | 'rejected';

const STATUS_PILLS: ReadonlyArray<readonly [QuotationStatusFilter, SalesKey]> = [
  ['all', 'quotations.filters.all'],
  ['in_progress', 'quotations.filters.inProgress'],
  ['invoiced', 'quotations.filters.invoiced'],
  ['ordered', 'quotations.filters.ordered'],
  ['rejected', 'quotations.filters.rejected'],
];

export function QuotationsFilters({ filters }: { filters: ReturnType<typeof useQuotationFilters> }) {
  const { t } = useTranslation('sales');
  const { t: common } = useTranslation('common');
  const reviews = {
    pending_approval: common('status.pending_approval'), awaiting_acceptance: common('status.awaiting_acceptance'),
    review_rejected: common('status.review_rejected'), customer_declined: common('status.customer_declined'), accepted: common('status.accepted'),
  };
  const { dateFrom, dateTo, status } = filters.params;
  const mobileLabel = t('quotations.filters.mobile');
  const searchLabel = t('quotations.searchPlaceholder');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input
            aria-label={searchLabel} placeholder={searchLabel} maxLength={120} hasLeadingIcon
            value={filters.search} onChange={(e) => filters.setSearch(e.target.value)}
          />
        </div>
        <div className="min-w-0 w-[calc(50%-0.25rem)] sm:w-56">
          <AsyncMultiSelect
            ariaLabel={t('invoices.filters.customerPlaceholder')}
            entityType="customers"
            value={filters.customers}
            allLabel={t('invoices.filters.customerPlaceholder')}
            searchPlaceholder={t('invoices.filters.customerSearch')}
            countLabel={(count) => t('invoices.filters.customersCount', { count })}
            clearLabel={t('invoices.filters.allCustomers')}
            mapOption={(c) => ({ value: c.id, label: c.businessName, description: c.accountNumber })}
            onChange={filters.selectCustomers}
          />
        </div>
        <div className="w-[calc(50%-0.25rem)] sm:w-40">
          <Input
            type="tel" maxLength={40} aria-label={mobileLabel} placeholder={mobileLabel}
            value={filters.mobile} onChange={(e) => filters.setMobile(e.target.value)}
          />
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:w-72">
          <DatePicker value={dateFrom ?? ''} placeholder={t('invoices.filters.dateFrom')} ariaLabel={t('invoices.filters.dateFrom')} onChange={filters.setFrom} />
          <DatePicker value={dateTo ?? ''} placeholder={t('invoices.filters.dateTo')} ariaLabel={t('invoices.filters.dateTo')} onChange={filters.setTo} />
        </div>
        {filters.controls}
        {filters.hasFilters && (
          <Button type="button" size="xs" variant="ghost" onClick={filters.clear}>
            <X className="size-3.5" /> {t('invoices.filters.clear')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {(['pending_approval', 'awaiting_acceptance', 'accepted', 'review_rejected', 'customer_declined'] as const).map(id => (
          <Button key={id} size="xs" variant={status === id ? 'dark' : 'outline'} aria-pressed={status === id} onClick={() => filters.setStatus(id)}>
            {reviews[id]}
          </Button>
        ))}
        {STATUS_PILLS.map(([id, labelKey]) => (
          <Button key={id} size="xs" variant={status === id ? 'dark' : 'outline'} aria-pressed={status === id} onClick={() => filters.setStatus(id)}>
            {t(labelKey)}
          </Button>
        ))}
        <Button size="xs" variant="ghost" onClick={() => filters.selectMonth(0)}>{t('statement.thisMonth')}</Button>
        <Button size="xs" variant="ghost" onClick={() => filters.selectMonth(-1)}>{t('statement.lastMonth')}</Button>
      </div>
    </div>
  );
}
