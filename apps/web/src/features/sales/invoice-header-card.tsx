import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Badge } from '../../components/ui/badge';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { Select } from '../../components/ui/select';
import type { SearchPartyHit } from '../masters/masters-search.api';
import type { SalesRegisterResponse } from './sales-register.api';

export interface InvoiceHeaderCardProps {
  salespeople: SalesRegisterResponse['salespeople'];
  priceLists?: SalesRegisterResponse['priceLists'];
  activeCustomerId: string;
  selectedCustomer?: { creditLimit: number; openBalance?: number } | null;
  customerFallback?: ComboboxOption;
  invoiceDate: string;
  dueDate: string;
  reference: string;
  salespersonId: string;
  priceListId: string;
  appliedPriceListName?: string | null;
  notes: string;
  currencyPrefix: string;
  moreOpen: boolean;
  onToggleMore: () => void;
  onCreateCustomer?: (query: string) => void;
  onChangeCustomer: (id: string, hit?: SearchPartyHit) => void;
  onChangeDate: (val: string) => void;
  onChangeDueDate: (val: string) => void;
  onChangeRef: (val: string) => void;
  onChangeSalesperson: (val: string) => void;
  onChangePriceList: (val: string) => void;
  onChangeNotes: (val: string) => void;
}

const mapCustomerOption = (c: SearchPartyHit, termLabel: string): ComboboxOption => ({
  value: c.id,
  label: c.businessName,
  description: `${c.accountNumber} · ${termLabel}`,
  keywords: `${c.accountNumber} ${c.phone}`,
});

export function InvoiceHeaderCard({
  salespeople, priceLists = [], activeCustomerId, selectedCustomer, customerFallback,
  invoiceDate, dueDate, reference, salespersonId, priceListId, appliedPriceListName, notes, currencyPrefix,
  moreOpen, onToggleMore, onCreateCustomer, onChangeCustomer, onChangeDate, onChangeDueDate, onChangeRef,
  onChangeSalesperson, onChangePriceList, onChangeNotes,
}: InvoiceHeaderCardProps) {
  const { t } = useTranslation(['sales', 'common']);
  const priceTierOptions = [
    { value: '', label: t('header.priceTierAuto') },
    { value: 'standard', label: t('header.priceTierStandard') },
    ...priceLists.map((pl) => ({ value: pl.id, label: pl.name })),
  ];

  return (
    <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="md:col-span-2">
        <AsyncEntityCombobox<SearchPartyHit>
          label={t('common:fields.customer')}
          entityType="customers"
          value={activeCustomerId}
          fallbackOption={customerFallback}
          placeholder={t('header.customerPlaceholder')}
          createLabel={onCreateCustomer ? t('header.addCustomer') : undefined}
          onCreate={onCreateCustomer}
          mapOption={(c) => mapCustomerOption(c, t('header.termDays', { days: c.termDays }))}
          onSelect={onChangeCustomer}
        />
        {selectedCustomer && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {selectedCustomer.openBalance !== undefined && (
              <>
                <span className="text-zinc-500">{t('header.balance')}</span>
                <Money amount={selectedCustomer.openBalance} prefix={currencyPrefix} mode="party" />
              </>
            )}
            {selectedCustomer.creditLimit > 0 && (
              <Badge color="sky">{t('header.limit')} <span dir="ltr">{formatDisplayCurrency(selectedCustomer.creditLimit, currencyPrefix)}</span></Badge>
            )}
            {appliedPriceListName && <Badge color="emerald">{appliedPriceListName}</Badge>}
          </div>
        )}
      </div>
      <Input type="date" label={t('header.invoiceDate')} value={invoiceDate} onChange={(e) => onChangeDate(e.target.value)} required />
      {priceLists.length > 0 && (
        <Select label={t('header.priceTier')} value={priceListId} options={priceTierOptions} onChange={onChangePriceList} />
      )}
      <div className="md:col-span-4">
        <button
          type="button"
          onClick={onToggleMore}
          aria-expanded={moreOpen}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
        >
          {moreOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />}
          {t('header.moreOptions')}
        </button>
      </div>
      {moreOpen && (
        <>
          <Input type="date" label={t('header.dueDateOptional')} value={dueDate} onChange={(e) => onChangeDueDate(e.target.value)} />
          <Input label={t('header.refOrder')} placeholder={t('common:states.optional')} value={reference} onChange={(e) => onChangeRef(e.target.value)} />
          {salespeople.length > 0 && (
            <Select
              label={t('header.salesperson')}
              value={salespersonId}
              options={[{ value: '', label: t('common:choices.none') }, ...salespeople.map((s) => ({ value: s.id, label: s.name }))]}
              onChange={onChangeSalesperson}
            />
          )}
          <div className={salespeople.length > 0 ? 'md:col-span-2' : 'md:col-span-3'}>
            <Input label={t('header.invoiceNotes')} placeholder={t('header.notesPlaceholder')} value={notes} onChange={(e) => onChangeNotes(e.target.value)} />
          </div>
        </>
      )}
    </div>
  );
}

export interface CreditLimitBannerProps {
  projectedExposure: number;
  creditLimit: number;
  currencyPrefix: string;
  override: boolean;
  onChangeOverride: (val: boolean) => void;
}

export function CreditLimitBanner({
  projectedExposure,
  creditLimit,
  currencyPrefix,
  override,
  onChangeOverride,
}: CreditLimitBannerProps) {
  const { t } = useTranslation('sales');

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-4 shrink-0" />
        <span>
          {creditLimit <= 0
            ? t('header.creditNotSetBanner', {
                exposure: isolateLtr(formatDisplayCurrency(projectedExposure, currencyPrefix)),
              })
            : t('header.creditBanner', {
                exposure: isolateLtr(formatDisplayCurrency(projectedExposure, currencyPrefix)),
                limit: isolateLtr(formatDisplayCurrency(creditLimit, currencyPrefix)),
              })}
        </span>
      </div>
      <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
        <input
          type="checkbox"
          checked={override}
          onChange={(e) => onChangeOverride(e.target.checked)}
          className="size-4 rounded"
        />
        <span>{t('header.managerOverride')}</span>
      </label>
    </div>
  );
}
