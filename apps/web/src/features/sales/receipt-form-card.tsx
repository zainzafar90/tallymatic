import { useTranslation } from 'react-i18next';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { TrancheMode } from '../khata/khata.types';
import type { SearchPartyHit } from '../masters/masters-search.api';

export interface ReceiptFormCardProps {
  activeCustId: string;
  customerFallback?: ComboboxOption;
  activeDate: string;
  activeBankCode: string;
  bankAccounts: Array<{ code: string; name: string }>;
  amountMajor: string;
  whtMajor: string;
  paymentMode: string;
  allocationMode: TrancheMode;
  reference: string;
  onSelectCustomer: (id: string) => void;
  onChangeDate: (val: string) => void;
  onChangeBank: (val: string) => void;
  onChangeAmount: (val: string) => void;
  onChangeWht: (val: string) => void;
  onChangeMode: (val: string) => void;
  onChangeAllocationMode: (val: TrancheMode) => void;
  onChangeReference: (val: string) => void;
}

const mapCustomerOption = (c: SearchPartyHit): ComboboxOption => ({
  value: c.id, label: c.businessName, description: c.accountNumber, keywords: `${c.accountNumber} ${c.phone}`,
});

export function ReceiptFormCard(props: ReceiptFormCardProps) {
  const { t } = useTranslation(['sales', 'common']);

  return (
    <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-3 dark:border-white/10 dark:bg-zinc-900/60">
      <AsyncEntityCombobox<SearchPartyHit>
        label={t('common:fields.customer')} entityType="customers" value={props.activeCustId}
        fallbackOption={props.customerFallback}
        placeholder={t('header.customerPlaceholder')} mapOption={mapCustomerOption} onSelect={props.onSelectCustomer}
      />
      <Input type="date" label={t('record.form.receiptDate')} value={props.activeDate} onChange={(e) => props.onChangeDate(e.target.value)} required />
      <Select label={t('record.form.depositTo')} value={props.activeBankCode} options={props.bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))} onChange={props.onChangeBank} />
      <Input label={t('record.form.amountReceived')} value={props.amountMajor} onChange={(e) => props.onChangeAmount(e.target.value)} placeholder="0.00" isMono required />
      <Input label={t('record.form.taxWithheld')} value={props.whtMajor} onChange={(e) => props.onChangeWht(e.target.value)} isMono />
      <Select
        label={t('record.form.paymentMethod')} value={props.paymentMode} onChange={props.onChangeMode}
        options={[
          { value: 'cash', label: t('inlineReceipt.modes.cash') },
          { value: 'bank_transfer', label: t('inlineReceipt.modes.bankTransfer') },
          { value: 'cheque', label: t('inlineReceipt.modes.cheque') },
        ]}
      />
      <Select
        label={t('record.form.splitMethod')} value={props.allocationMode} onChange={(m) => props.onChangeAllocationMode(m as TrancheMode)}
        options={[
          { value: 'pro_rata', label: t('record.form.proRata') },
          { value: 'priority_waterfall', label: t('record.form.priorityOrder') },
        ]}
      />
      <div className="md:col-span-2">
        <Input label={t('record.form.referenceSlip')} value={props.reference} onChange={(e) => props.onChangeReference(e.target.value)} placeholder={t('record.form.referencePlaceholder')} />
      </div>
    </div>
  );
}
