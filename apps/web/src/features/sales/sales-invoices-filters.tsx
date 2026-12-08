import { Search, X } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import type { SearchPartyHit } from '../masters/masters-search.api';

type SalesKey = ParseKeys<'sales'>;

const TYPE_FILTERS: ReadonlyArray<readonly ['all' | 'SI' | 'SC', SalesKey]> = [
  ['all', 'invoices.filters.all'],
  ['SI', 'invoices.filters.invoices'],
  ['SC', 'invoices.filters.creditNotes'],
];

const STATUS_FILTERS: ReadonlyArray<readonly ['all' | 'open' | 'paid', SalesKey]> = [
  ['all', 'invoices.filters.anyStatus'],
  ['open', 'invoices.filters.unpaid'],
  ['paid', 'invoices.filters.settled'],
];

export interface SalesInvoicesFiltersProps {
  search: string;
  customerId: string;
  dateFrom: string;
  dateTo: string;
  typeFilter: 'all' | 'SI' | 'SC';
  statusFilter: 'all' | 'open' | 'paid';
  onSearchChange: (val: string) => void;
  onCustomerChange: (val: string) => void;
  onDateFromChange: (val: string) => void;
  onDateToChange: (val: string) => void;
  onTypeChange: (val: 'all' | 'SI' | 'SC') => void;
  onStatusChange: (val: 'all' | 'open' | 'paid') => void;
  onClear: () => void;
}

export function SalesInvoicesFilters({
  search, customerId, dateFrom, dateTo, typeFilter, statusFilter,
  onSearchChange, onCustomerChange, onDateFromChange, onDateToChange, onTypeChange, onStatusChange, onClear,
}: SalesInvoicesFiltersProps) {
  const { t } = useTranslation('sales');
  const hasAny = Boolean(search || customerId || dateFrom || dateTo || typeFilter !== 'all' || statusFilter !== 'all');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input value={search} onChange={(e) => onSearchChange(e.target.value)} placeholder={t('invoices.searchPlaceholder')} hasLeadingIcon />
        </div>
        <div className="w-56">
          <AsyncEntityCombobox<SearchPartyHit>
            compact
            entityType="customers"
            value={customerId}
            placeholder={t('invoices.filters.customerPlaceholder')}
            mapOption={(c) => ({ value: c.id, label: c.businessName, description: c.accountNumber })}
            onSelect={(id) => onCustomerChange(id)}
          />
        </div>
        <div className="w-36">
          <DatePicker compact value={dateFrom} placeholder={t('invoices.filters.dateFrom')} ariaLabel={t('invoices.filters.dateFrom')} onChange={onDateFromChange} />
        </div>
        <div className="w-36">
          <DatePicker compact value={dateTo} placeholder={t('invoices.filters.dateTo')} ariaLabel={t('invoices.filters.dateTo')} onChange={onDateToChange} />
        </div>
        {hasAny && (
          <Button type="button" size="xs" variant="ghost" onClick={onClear}>
            <X className="size-3.5" /> {t('invoices.filters.clear')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {TYPE_FILTERS.map(([id, labelKey]) => (
          <Button key={id} size="xs" variant={typeFilter === id ? 'dark' : 'outline'} onClick={() => onTypeChange(id)}>
            {t(labelKey)}
          </Button>
        ))}
        <span className="mx-1 h-4 w-px bg-zinc-950/10 dark:bg-white/10" />
        {STATUS_FILTERS.map(([id, labelKey]) => (
          <Button key={id} size="xs" variant={statusFilter === id ? 'dark' : 'outline'} onClick={() => onStatusChange(id)}>
            {t(labelKey)}
          </Button>
        ))}
      </div>
    </div>
  );
}
