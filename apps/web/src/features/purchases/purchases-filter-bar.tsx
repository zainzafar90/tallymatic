import type { ReactNode } from 'react';
import { PAYMENT_MODES } from '@tezaccount/shared';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SearchPartyHit } from '../masters/masters-search.api';
import type { PurchasesTab } from './purchases-page';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchasesFilterBarProps {
  tab: PurchasesTab;
  ranges: ReactNode;
  filter?: string;
  onFilterChange: (value: string) => void;
  supplierId?: string;
  suppliers: PurchasesOverviewDto['suppliers'];
  canFilterSupplier: boolean;
  onSupplierChange: (value: string) => void;
  bankAccountId?: string;
  bankAccounts: PurchasesOverviewDto['bankAccounts'];
  onBankChange: (value: string) => void;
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
  supplierId, suppliers, canFilterSupplier, onSupplierChange, filter, onFilterChange,
  bankAccountId, bankAccounts, onBankChange, ranges,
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
  const { t } = useTranslation(['purchases', 'common', 'sales']);
  const selected = suppliers.find(item => item.id === supplierId);
  const byTab = {
    bills: [
      { value: 'VI', label: t('page.invoiceType') }, { value: 'VC', label: t('page.creditType') },
    ],
    orders: [
      { value: 'pending_approval', label: t('common:status.pending_approval') },
      { value: 'rejected', label: t('common:status.rejected') },
      { value: 'approved', label: t('common:status.approved') },
      { value: 'partially_fulfilled', label: t('common:status.partially_fulfilled') },
      { value: 'fulfilled', label: t('common:status.fulfilled') },
      { value: 'voided', label: t('common:status.voided') },
    ],
    payments: [
      { value: 'posted', label: t('common:status.posted') }, { value: 'voided', label: t('common:status.voided') },
    ],
  };
  const filterLabel = tab === 'bills' ? t('page.billType') : t('common:fields.status');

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
            maxLength={120}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('page.searchPlaceholder')}
            hasLeadingIcon
          />
        </div>

        {canFilterSupplier && (
          <div className="w-52">
            <AsyncEntityCombobox<SearchPartyHit>
              entityType="suppliers" value={supplierId ?? ''} ariaLabel={t('common:fields.supplier')}
              placeholder={t('newBill.searchSupplier')} onSelect={onSupplierChange}
              fallbackOption={selected && { value: selected.id, label: selected.businessName }}
              mapOption={item => ({ value: item.id, label: item.businessName, description: item.accountNumber })}
            />
          </div>
        )}
        <div className="w-40">
          <Select
            ariaLabel={filterLabel} value={filter ?? 'all'} onChange={onFilterChange}
            options={[{ value: 'all', label: filterLabel }, ...byTab[tab]]}
          />
        </div>

        {tab === 'bills' && (
          <div className="w-36">
            <Select
              ariaLabel={t('common:fields.status')}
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
              ariaLabel={t('payment.method')}
              value={paymentMode}
              options={[
                { value: 'all', label: t('common:choices.all') },
                ...PAYMENT_MODES.map(value => ({ value, label: t(`sales:paymentModes.${value}`) })),
              ]}
              onChange={onPaymentModeChange}
            />
          </div>
        )}

        <Input type="date" aria-label={t('common:fields.from')} value={dateFrom} onChange={(e) => onDateFromChange(e.target.value)} className="w-36" />
        <Input type="date" aria-label={t('common:fields.to')} value={dateTo} onChange={(e) => onDateToChange(e.target.value)} className="w-36" />
        {tab === 'payments' && bankAccounts.length > 0 && (
          <div className="w-44">
            <Select
              ariaLabel={t('payments.filterAccount')} value={bankAccountId ?? ''} onChange={onBankChange}
              options={[
                { value: '', label: t('payments.columns.cashBank') },
                ...bankAccounts.map(account => ({ value: account.id, label: account.name })),
              ]}
            />
          </div>
        )}
        {ranges}
      </div>
    </div>
  );
}
