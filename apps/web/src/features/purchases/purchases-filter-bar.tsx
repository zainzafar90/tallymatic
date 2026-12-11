import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { PurchasesTab } from './purchases-page';

export interface PurchasesFilterBarProps {
  tab: PurchasesTab;
  totals: Record<PurchasesTab, number>;
  search: string;
  statusFilter: 'all' | 'open' | 'paid';
  paymentMode: string;
  dateFrom: string;
  dateTo: string;
  onSelectTab: (tab: PurchasesTab) => void;
  onSearchChange: (val: string) => void;
  onStatusFilterChange: (val: 'all' | 'open' | 'paid') => void;
  onPaymentModeChange: (val: string) => void;
  onDateFromChange: (val: string) => void;
  onDateToChange: (val: string) => void;
}

export function PurchasesFilterBar({
  tab,
  totals,
  search,
  statusFilter,
  paymentMode,
  dateFrom,
  dateTo,
  onSelectTab,
  onSearchChange,
  onStatusFilterChange,
  onPaymentModeChange,
  onDateFromChange,
  onDateToChange,
}: PurchasesFilterBarProps) {
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant={tab === 'orders' ? 'dark' : 'outline'} onClick={() => onSelectTab('orders')}>
          {t('page.tabs.orders', { total: totals.orders })}
        </Button>
        <Button size="xs" variant={tab === 'bills' ? 'dark' : 'outline'} onClick={() => onSelectTab('bills')}>
          {t('page.tabs.bills', { total: totals.bills })}
        </Button>
        <Button size="xs" variant={tab === 'payments' ? 'dark' : 'outline'} onClick={() => onSelectTab('payments')}>
          {t('page.tabs.payments', { total: totals.payments })}
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-2.5">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('page.searchPlaceholder')}
            hasLeadingIcon
          />
        </div>

        {tab === 'bills' && (
          <div className="w-36">
            <Select
              value={statusFilter}
              options={[
                { value: 'all', label: t('common:choices.all') },
                { value: 'open', label: t('page.statusFilter.open') },
                { value: 'paid', label: t('page.statusFilter.paid') },
              ]}
              onChange={(val) => onStatusFilterChange(val as 'all' | 'open' | 'paid')}
            />
          </div>
        )}

        {tab === 'payments' && (
          <div className="w-40">
            <Select
              value={paymentMode}
              options={[
                { value: 'all', label: t('common:choices.all') },
                { value: 'cash', label: t('payment.methods.cash') },
                { value: 'bank_transfer', label: t('payment.methods.bank_transfer') },
                { value: 'cheque', label: t('payment.methods.cheque') },
              ]}
              onChange={onPaymentModeChange}
            />
          </div>
        )}

        <Input type="date" aria-label={t('common:fields.from')} value={dateFrom} onChange={(e) => onDateFromChange(e.target.value)} className="w-36" />
        <Input type="date" aria-label={t('common:fields.to')} value={dateTo} onChange={(e) => onDateToChange(e.target.value)} className="w-36" />
      </div>
    </div>
  );
}
