import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Badge } from '../../components/ui/badge';
import type { ComboboxOption } from '../../components/ui/combobox';
import { DatePicker } from '../../components/ui/date-picker';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { Select } from '../../components/ui/select';
import type { SearchPartyHit } from '../masters/masters-search.api';
import type { SalesRegisterResponse } from '../sales/sales-register.api';

export interface QuotationWorkbenchHeaderProps {
  docType: 'SQ' | 'SO';
  isNew: boolean;
  isEditable: boolean;
  customerId: string;
  customerFallback?: ComboboxOption;
  selectedCustomerSummary: { creditLimit: number; openBalance?: number } | null;
  docDate: string;
  dueDate: string;
  reference: string;
  salespersonId: string;
  notes: string;
  salespeople: SalesRegisterResponse['salespeople'];
  currencyPrefix: string;
  onChangeDocType: (next: 'SQ' | 'SO') => void;
  onSelectCustomer: (id: string, hit?: SearchPartyHit) => void;
  onChangeDocDate: (val: string) => void;
  onChangeDueDate: (val: string) => void;
  onChangeReference: (val: string) => void;
  onChangeSalesperson: (val: string) => void;
  onChangeNotes: (val: string) => void;
}

export function QuotationWorkbenchHeader({
  docType, isNew, isEditable, customerId, customerFallback, selectedCustomerSummary,
  docDate, dueDate, reference, salespersonId, notes, salespeople, currencyPrefix,
  onChangeDocType, onSelectCustomer, onChangeDocDate, onChangeDueDate,
  onChangeReference, onChangeSalesperson, onChangeNotes,
}: QuotationWorkbenchHeaderProps) {
  const { t } = useTranslation(['sales', 'common']);

  return (
    <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="md:col-span-2">
        <AsyncEntityCombobox<SearchPartyHit>
          label={t('common:fields.customer')}
          entityType="customers"
          value={customerId}
          fallbackOption={customerFallback}
          placeholder={t('header.customerPlaceholder')}
          disabled={!isEditable}
          mapOption={(c) => ({
            value: c.id,
            label: c.businessName,
            description: t('header.termDays', { days: c.termDays }),
            keywords: `${c.accountNumber} ${c.phone}`,
          })}
          onSelect={onSelectCustomer}
        />
        {selectedCustomerSummary && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {selectedCustomerSummary.openBalance !== undefined && (
              <>
                <span className="text-zinc-500">{t('header.balance')}</span>
                <Money amount={selectedCustomerSummary.openBalance} prefix={currencyPrefix} mode="party" />
              </>
            )}
            {selectedCustomerSummary.creditLimit > 0 && (
              <Badge color="sky">
                {t('header.limit')} <span dir="ltr">{formatDisplayCurrency(selectedCustomerSummary.creditLimit, currencyPrefix)}</span>
              </Badge>
            )}
          </div>
        )}
      </div>

      <DatePicker label={t('quotations.fields.docDate')} value={docDate} disabled={!isEditable} required onChange={onChangeDocDate} />
      <DatePicker label={t('quotations.fields.validUntil')} value={dueDate} disabled={!isEditable} onChange={onChangeDueDate} />

      {isNew && (
        <Select
          label={t('quotations.fields.docType')}
          value={docType}
          options={[
            { value: 'SQ', label: t('quotations.types.SQ') },
            { value: 'SO', label: t('quotations.types.SO') },
          ]}
          onChange={(v) => onChangeDocType(v === 'SO' ? 'SO' : 'SQ')}
        />
      )}

      <Input
        label={t('quotations.fields.docNo')}
        placeholder={t('quotations.fields.docNoPlaceholder')}
        value={reference}
        disabled={!isEditable}
        onChange={(e) => onChangeReference(e.target.value)}
      />

      {salespeople.length > 0 && (
        <Select
          label={t('header.salesperson')}
          value={salespersonId}
          disabled={!isEditable}
          options={[{ value: '', label: t('common:choices.none') }, ...salespeople.map((s) => ({ value: s.id, label: s.name }))]}
          onChange={onChangeSalesperson}
        />
      )}

      <div className={isNew && salespeople.length > 0 ? 'md:col-span-1' : 'md:col-span-2'}>
        <Input
          label={t('common:fields.notes')}
          placeholder={t('quotations.fields.notesPlaceholder')}
          value={notes}
          disabled={!isEditable}
          onChange={(e) => onChangeNotes(e.target.value)}
        />
      </div>
    </div>
  );
}
