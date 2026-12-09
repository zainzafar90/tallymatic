import { Search, X } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { AsyncMultiSelect } from '../../components/ui/async-multi-select';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import type { SelectOption } from '../../components/ui/select';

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
  customers: SelectOption[];
  dateFrom: string;
  dateTo: string;
  typeFilter: 'all' | 'SI' | 'SC';
  statusFilter: 'all' | 'open' | 'paid';
  onSearchChange: (val: string) => void;
  onCustomersChange: (val: SelectOption[]) => void;
  onDateFromChange: (val: string) => void;
  onDateToChange: (val: string) => void;
  onTypeChange: (val: 'all' | 'SI' | 'SC') => void;
  onStatusChange: (val: 'all' | 'open' | 'paid') => void;
  onClear: () => void;
}

export function SalesInvoicesFilters({
  search, customers, dateFrom, dateTo, typeFilter, statusFilter,
  onSearchChange, onCustomersChange, onDateFromChange, onDateToChange, onTypeChange, onStatusChange, onClear,
}: SalesInvoicesFiltersProps) {
  const { t } = useTranslation('sales');
  const hasAny = Boolean(search || customers.length > 0 || dateFrom || dateTo || typeFilter !== 'all' || statusFilter !== 'all');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input value={search} onChange={(e) => onSearchChange(e.target.value)} placeholder={t('invoices.searchPlaceholder')} hasLeadingIcon />
        </div>
        <div className="w-56">
          <AsyncMultiSelect
            ariaLabel={t('invoices.filters.customerPlaceholder')}
            entityType="customers"
            value={customers}
            allLabel={t('invoices.filters.customerPlaceholder')}
            searchPlaceholder={t('invoices.filters.customerSearch')}
            countLabel={(count) => t('invoices.filters.customersCount', { count })}
            clearLabel={t('invoices.filters.allCustomers')}
            mapOption={(c) => ({ value: c.id, label: c.businessName, description: c.accountNumber })}
            onChange={onCustomersChange}
          />
        </div>
        <div className="w-36">
          <DatePicker value={dateFrom} placeholder={t('invoices.filters.dateFrom')} ariaLabel={t('invoices.filters.dateFrom')} onChange={onDateFromChange} />
        </div>
        <div className="w-36">
          <DatePicker value={dateTo} placeholder={t('invoices.filters.dateTo')} ariaLabel={t('invoices.filters.dateTo')} onChange={onDateToChange} />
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
