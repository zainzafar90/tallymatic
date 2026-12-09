import { Search, X } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { AsyncMultiSelect } from '../../components/ui/async-multi-select';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import type { SelectOption } from '../../components/ui/select';

type SalesKey = ParseKeys<'sales'>;
export type QuotationStatusFilter = 'all' | 'in_progress' | 'invoiced' | 'ordered' | 'rejected';

const STATUS_PILLS: ReadonlyArray<readonly [QuotationStatusFilter, SalesKey]> = [
  ['all', 'quotations.filters.all'],
  ['in_progress', 'quotations.filters.inProgress'],
  ['invoiced', 'quotations.filters.invoiced'],
  ['ordered', 'quotations.filters.ordered'],
  ['rejected', 'quotations.filters.rejected'],
];

export interface QuotationsFiltersProps {
  search: string;
  customers: SelectOption[];
  dateFrom: string;
  dateTo: string;
  status: QuotationStatusFilter;
  onSearchChange: (val: string) => void;
  onCustomersChange: (val: SelectOption[]) => void;
  onDateFromChange: (val: string) => void;
  onDateToChange: (val: string) => void;
  onStatusChange: (val: QuotationStatusFilter) => void;
  onClear: () => void;
}

export function QuotationsFilters({
  search, customers, dateFrom, dateTo, status,
  onSearchChange, onCustomersChange, onDateFromChange, onDateToChange, onStatusChange, onClear,
}: QuotationsFiltersProps) {
  const { t } = useTranslation('sales');
  const hasAny = Boolean(search || customers.length > 0 || dateFrom || dateTo || status !== 'all');

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input value={search} onChange={(e) => onSearchChange(e.target.value)} placeholder={t('quotations.searchPlaceholder')} hasLeadingIcon />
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
        {STATUS_PILLS.map(([id, labelKey]) => (
          <Button key={id} size="xs" variant={status === id ? 'dark' : 'outline'} onClick={() => onStatusChange(id)}>
            {t(labelKey)}
          </Button>
        ))}
      </div>
    </div>
  );
}
