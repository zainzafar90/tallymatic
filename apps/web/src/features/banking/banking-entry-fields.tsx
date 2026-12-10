import { convertTxnToBaseMinor } from '@tezaccount/accounting-core';
import { CURRENCY_BY_CODE, minorToNumber, normalizeExchangeRateString, toMinor } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { BankingDrawerMode } from './banking-action-drawer';
import type { BankingEntryForm } from './banking-entry-form';
import type { BankingOverviewDto } from './banking.types';

function previewTransferBase(amount: string, rate: string, foreignCcy: string): number | null {
  try {
    const digits = CURRENCY_BY_CODE.get(foreignCcy)?.minorDigits ?? 2;
    const txn = toMinor(amount.trim(), digits);
    const rateStr = normalizeExchangeRateString(rate.trim());

    return txn > 0n ? minorToNumber(convertTxnToBaseMinor(txn, rateStr, digits, 2)) : null;
  } catch {
    return null;
  }
}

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
  const bankOptions = data.bankAccounts.map((b) => {
    const ccy = b.currencyCode && b.currencyCode !== 'PKR' ? ` · ${b.currencyCode}` : '';

    return { value: b.code, label: `${b.name} (${b.code})${ccy}` };
  });
  const baseBankOptions = data.bankAccounts
    .filter((b) => !b.currencyCode || b.currencyCode === 'PKR')
    .map((b) => ({ value: b.code, label: `${b.name} (${b.code})` }));
  const customerOptions = data.customers.map((c) => ({ value: c.id, label: c.name }));
  const supplierOptions = data.suppliers.map((s) => ({ value: s.id, label: s.name }));
  const fromBank = data.bankAccounts.find((b) => b.code === form.fromCode);
  const toBank = data.bankAccounts.find((b) => b.code === form.toCode);
  const fromCcy = (fromBank?.currencyCode ?? 'PKR').toUpperCase();
  const toCcy = (toBank?.currencyCode ?? 'PKR').toUpperCase();
  const isBaseForeignTransfer = mode === 'transfer' && fromCcy !== toCcy && (fromCcy === 'PKR' || toCcy === 'PKR');
  const isDualForeignTransfer = mode === 'transfer' && fromCcy !== 'PKR' && toCcy !== 'PKR' && fromCcy !== toCcy;
  const isSameForeignTransfer = mode === 'transfer' && fromCcy !== 'PKR' && fromCcy === toCcy;
  const foreignCcy = fromCcy !== 'PKR' ? fromCcy : toCcy;
  const transferBasePreview = isBaseForeignTransfer && form.amount && form.exchangeRate
    ? previewTransferBase(form.amount, form.exchangeRate, foreignCcy)
    : null;
  const amountLabel = mode === 'transfer' && (isBaseForeignTransfer || isSameForeignTransfer)
    ? `Amount (${foreignCcy})`
    : t('banking:drawer.amountPkr');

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
            <Select label={t('banking:drawer.bankAccount')} value={form.fromCode} options={baseBankOptions} onChange={(v) => onChange('fromCode', v)} />
          </div>
        </>
      )}

      {mode === 'transfer' && (
        <>
          <Select label={t('banking:drawer.transferFrom')} value={form.fromCode} options={bankOptions} onChange={(v) => onChange('fromCode', v)} />
          <Select label={t('banking:drawer.transferTo')} value={form.toCode} options={bankOptions} onChange={(v) => onChange('toCode', v)} />
          {isBaseForeignTransfer && (
            <div className="space-y-1.5">
              <Input
                id="bank-transfer-rate"
                label={`Exchange Rate (1 ${foreignCcy} = PKR, optional if saved)`}
                value={form.exchangeRate}
                onChange={(e) => onChange('exchangeRate', e.target.value)}
                placeholder="e.g. 280.0000"
                isMono
              />
              {transferBasePreview !== null && (
                <p className="font-mono-num text-[11px] text-emerald-700 dark:text-emerald-400">
                  PKR equivalent: {formatDisplayCurrency(transferBasePreview, 'PKR')}
                </p>
              )}
            </div>
          )}
          {isSameForeignTransfer && (
            <p className="rounded-lg bg-zinc-50 px-3 py-2 text-[11px] text-zinc-600 dark:bg-white/5 dark:text-zinc-300">
              Moves {foreignCcy} at the source bank&apos;s moving-average PKR carrying rate.
            </p>
          )}
          {isDualForeignTransfer && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-[11px] text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
              Direct transfers between {fromCcy} and {toCcy} are not supported — route through a PKR bank account.
            </p>
          )}
        </>
      )}

      {(mode === 'expense' || mode === 'receipt') && (
        <>
          <Select
            label={mode === 'receipt' ? t('banking:drawer.depositInto') : t('banking:drawer.payFrom')}
            value={form.fromCode}
            options={baseBankOptions}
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

      <Input id="bank-amt" label={amountLabel} value={form.amount} onChange={(e) => onChange('amount', e.target.value)} isMono required />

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
