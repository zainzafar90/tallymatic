import { useTranslation } from 'react-i18next';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { BankingDrawerMode } from './banking-action-drawer';
import type { BankingEntryForm } from './banking-entry-form';
import type { BankingOverviewDto } from './banking.types';

export interface BankingEntryFieldsProps {
  mode: BankingDrawerMode;
  data: BankingOverviewDto;
  form: BankingEntryForm;
  onChange: <K extends keyof BankingEntryForm>(key: K, value: BankingEntryForm[K]) => void;
}

export function BankingEntryFields({ mode, data, form, onChange }: BankingEntryFieldsProps) {
  const { t } = useTranslation(['banking', 'common']);
  const targetCategory = mode === 'receipt' ? 'income' : 'expense';
  const offsetOptions = data.expenseAccounts
    .filter((a) => a.category === targetCategory)
    .map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }));
  const bankOptions = data.bankAccounts.map((b) => ({ value: b.code, label: `${b.name} (${b.code})` }));
  const customerOptions = data.customers.map((c) => ({ value: c.id, label: c.name }));
  const supplierOptions = data.suppliers.map((s) => ({ value: s.id, label: s.name }));

  return (
    <>
      <Input
        id="bank-entry-date"
        type="date"
        label={mode === 'pdc' ? t('banking:drawer.chequeDate') : t('common:fields.date')}
        value={form.entryDate}
        onChange={(e) => onChange('entryDate', e.target.value)}
        required
      />

      {mode === 'pdc' && (
        <>
          <Select
            label={t('banking:drawer.direction')}
            value={form.direction}
            options={[
              { value: 'PDCR', label: t('banking:drawer.directionReceived') },
              { value: 'PDCP', label: t('banking:drawer.directionGiven') },
            ]}
            onChange={(v) => onChange('direction', v as BankingEntryForm['direction'])}
          />
          {form.direction === 'PDCR' ? (
            <Select searchable clearable label={t('common:fields.customer')} placeholder={t('banking:drawer.searchCustomer')} value={form.customerId} options={customerOptions} onChange={(v) => onChange('customerId', v)} />
          ) : (
            <Select searchable clearable label={t('common:fields.supplier')} placeholder={t('banking:drawer.searchSupplier')} value={form.supplierId} options={supplierOptions} onChange={(v) => onChange('supplierId', v)} />
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input id="pdc-no" label={t('banking:drawer.chequeNumber')} value={form.chequeNumber} onChange={(e) => onChange('chequeNumber', e.target.value)} isMono required />
            <Input id="pdc-bank" label={t('banking:drawer.issuingBank')} value={form.issuingBank} onChange={(e) => onChange('issuingBank', e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input id="pdc-date" type="date" label={t('banking:drawer.depositDue')} value={form.depositDate} onChange={(e) => onChange('depositDate', e.target.value)} required />
            <Select label={t('banking:drawer.bankAccount')} value={form.fromCode} options={bankOptions} onChange={(v) => onChange('fromCode', v)} />
          </div>
        </>
      )}

      {mode === 'transfer' && (
        <>
          <Select label={t('banking:drawer.transferFrom')} value={form.fromCode} options={bankOptions} onChange={(v) => onChange('fromCode', v)} />
          <Select label={t('banking:drawer.transferTo')} value={form.toCode} options={bankOptions} onChange={(v) => onChange('toCode', v)} />
        </>
      )}

      {(mode === 'expense' || mode === 'receipt') && (
        <>
          <Select
            label={mode === 'receipt' ? t('banking:drawer.depositInto') : t('banking:drawer.payFrom')}
            value={form.fromCode}
            options={bankOptions}
            onChange={(v) => onChange('fromCode', v)}
          />
          <Select
            searchable
            clearable
            label={mode === 'receipt' ? t('banking:drawer.incomeCategory') : t('banking:drawer.expenseCategory')}
            placeholder={t('banking:drawer.searchAccount')}
            value={form.offsetCode}
            options={offsetOptions}
            onChange={(v) => onChange('offsetCode', v)}
          />
        </>
      )}

      {mode === 'contra' && (
        <>
          <Select searchable clearable label={t('banking:drawer.contraCustomer')} placeholder={t('banking:drawer.searchCustomer')} value={form.customerId} options={customerOptions} onChange={(v) => onChange('customerId', v)} />
          <Select searchable clearable label={t('banking:drawer.contraSupplier')} placeholder={t('banking:drawer.searchSupplier')} value={form.supplierId} options={supplierOptions} onChange={(v) => onChange('supplierId', v)} />
        </>
      )}

      <Input id="bank-amt" label={t('banking:drawer.amountPkr')} value={form.amount} onChange={(e) => onChange('amount', e.target.value)} isMono required />

      {mode !== 'pdc' && (
        <Input
          id="bank-memo"
          label={t('banking:drawer.notes')}
          value={form.memo}
          onChange={(e) => onChange('memo', e.target.value)}
          required={mode === 'expense' || mode === 'receipt'}
        />
      )}
    </>
  );
}
