import { useReducer } from 'react';
import type { ParseKeys } from 'i18next';
import { CURRENCIES_148, CURRENCY_BY_CODE, minorToDecimalString, minorToNumber, toMinor, type PaymentDraft, type PaymentMode, type TrancheAllocationMode } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { bankOnlyAccounts, resolvePayAccount } from '../sales/payment-method-account';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { useDocumentDraft } from '../drafts/use-document-draft';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useRecordSupplierPaymentMutation } from './purchases.queries';
import type { PurchasesOverviewDto } from './purchases.types';
import { previewForeignMajorBase, resolveSupplierPaymentDefaults } from './supplier-bill-rows';
import { apiErrorMessage } from '../../app/api-error-message';

const PAY_CURRENCIES = CURRENCIES_148.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }));

export interface SupplierPaymentDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  initialSupplierId?: string;
  onClose: () => void;
}

type PurchasesKey = ParseKeys<'purchases'>;

const MODE_OPTIONS: Array<{ value: TrancheAllocationMode; labelKey: PurchasesKey }> = [
  { value: 'pro_rata', labelKey: 'payment.alloc.pro_rata' },
  { value: 'priority_waterfall', labelKey: 'payment.alloc.priority_waterfall' },
];

const PAYMENT_METHODS: Array<{ value: PaymentMode; labelKey: PurchasesKey }> = [
  { value: 'bank_transfer', labelKey: 'payment.methods.bank_transfer' },
  { value: 'cash', labelKey: 'payment.methods.cash' },
  { value: 'cheque', labelKey: 'payment.methods.cheque' },
];

const WHT_PRESETS: Array<{ value: string; labelKey: PurchasesKey }> = [
  { value: '0', labelKey: 'payment.wht.none' },
  { value: '4.5', labelKey: 'payment.wht.goodsFiler' },
  { value: '5.5', labelKey: 'payment.wht.goodsNonFiler' },
  { value: '9', labelKey: 'payment.wht.servicesFiler' },
];

export function SupplierPaymentDrawer({ isOpen, data, initialSupplierId, onClose }: SupplierPaymentDrawerProps) {
  const defaultSupplier = initialSupplierId ? data.suppliers.find((s) => s.id === initialSupplierId) : undefined;
  const initDefaults = defaultSupplier ? resolveSupplierPaymentDefaults(data, defaultSupplier.id, true) : null;

  const draft = useDocumentDraft();
  const [values, update] = useReducer((state: PaymentDraft, patch: Partial<PaymentDraft>) => ({ ...state, ...patch }), {
    kind: 'payment', supplierId: defaultSupplier?.id ?? '', paymentDate: data.today,
    paymentMode: initDefaults?.preferBank ? 'bank_transfer' : 'cash', cashMajor: initDefaults?.amount ?? '',
    whtPreset: '0', whtMajor: '0', bankCode: '', allocationMode: 'pro_rata',
    currencyCode: initDefaults?.currencyCode ?? 'PKR', exchangeRate: '', notes: '',
  });
  const { supplierId, paymentDate, paymentMode, cashMajor, whtPreset, whtMajor, bankCode, allocationMode, currencyCode, exchangeRate, notes } = values;
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const fxEnabled = Boolean(useSmartSettings().data?.modules.fx);
  const payMutation = useRecordSupplierPaymentMutation();

  const isForeign = currencyCode !== 'PKR';
  const displayPrefix = isForeign ? currencyCode : currencyPrefix;
  const digits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;
  const parseAmount = (raw: string) => (/^\d+(?:\.\d+)?$/.test(raw.trim()) ? toMinor(raw.trim(), digits) : 0n);
  const grossMinor = parseAmount(cashMajor) + parseAmount(whtMajor);
  const totalSettled = minorToNumber(grossMinor, digits);
  const supplierOptions = data.suppliers.map((s) => ({
    value: s.id,
    label: s.businessName,
    description: formatDisplayCurrency(s.balanceDue, currencyPrefix),
    keywords: `${s.accountNumber} ${s.phone ?? ''}`,
  }));
  const isCash = paymentMode === 'cash';
  const eligibleBanks = bankOnlyAccounts(data.bankAccounts).filter((b) => {
    const bCcy = (b.currencyCode ?? 'PKR').toUpperCase();

    return isForeign ? (bCcy === 'PKR' || bCcy === currencyCode) : bCcy === 'PKR';
  });
  const bankOptions = eligibleBanks.map((b) => ({
    value: b.code,
    label: `${b.code} · ${b.name}${b.currencyCode && b.currencyCode !== 'PKR' ? ` · ${b.currencyCode}` : ''}`,
  }));
  const validBankCode = eligibleBanks.some((b) => b.code === bankCode) ? bankCode : '';
  const payAccountCode = resolvePayAccount(paymentMode, validBankCode);
  const bankCcy = (data.bankAccounts.find((b) => b.code === payAccountCode)?.currencyCode ?? 'PKR').toUpperCase();
  const isSameForeignBank = isForeign && bankCcy === currencyCode;
  const basePreview = isForeign && !isSameForeignBank ? previewForeignMajorBase(cashMajor, currencyCode, exchangeRate) : null;

  function handleSelectSupplier(nextId: string) {
    const next = resolveSupplierPaymentDefaults(data, nextId, fxEnabled);

    update({
      supplierId: nextId, currencyCode: next.currencyCode, cashMajor: next.amount, exchangeRate: '', whtPreset: '0', whtMajor: '0',
      paymentMode: next.preferBank ? 'bank_transfer' : paymentMode,
    });
  }

  function handlePresetChange(rateStr: string) {
    const rateBps = toMinor(rateStr, 2);
    const whtMinor = (grossMinor * rateBps + 5000n) / 10000n;
    const format = (minor: bigint) => digits === 0 ? minor.toString() : minorToDecimalString(minor, digits);

    update({
      whtPreset: rateStr,
      cashMajor: grossMinor > 0n ? format(grossMinor - whtMinor) : '',
      whtMajor: whtMinor ? format(whtMinor) : '0',
    });
  }

  async function handlePost() {
    if (!supplierId) {
      toast.error(t('payment.selectSupplier'));

      return;
    }

    if (!payAccountCode) {
      toast.error(t('payment.selectBank'));

      return;
    }

    try {
      const res = await payMutation.mutateAsync({
        draft: draft.source,
        supplierId,
        paymentDate,
        currencyCode,
        exchangeRate: isForeign && !isSameForeignBank && exchangeRate.trim() ? exchangeRate.trim() : undefined,
        amountMajor: cashMajor,
        whtMajor: whtMajor || '0',
        paymentMode,
        bankAccountCode: payAccountCode,
        allocationMode,
        notes: notes.trim() || undefined,
      });

      toast.success(t('payment.posted', { number: res.payment.voucherNo }));
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => handlePost());

  return (
    <SheetDialog isOpen={isOpen} title={t('payment.title')} subtitle={t('payment.subtitle')} size="xl" onClose={onClose}>
      <form {...formProps} className="space-y-4">
        <DocumentDraftPanel state={draft} payload={values} disabled={payMutation.isPending} onRestore={({ payload }) => {
          if (payload.kind === 'payment') {
            update(payload);
          }
        }} />
        <Combobox label={t('common:fields.supplier')} value={supplierId} placeholder={t('payment.searchSupplier')} options={supplierOptions} onChange={handleSelectSupplier} />
        <div className="grid grid-cols-2 gap-3">
          <Input id="vp-date" type="date" label={t('payment.paymentDate')} value={paymentDate} onChange={(e) => update({ paymentDate: e.target.value })} required />
          <Select label={t('payment.method')} value={paymentMode} options={PAYMENT_METHODS.map((m) => ({ value: m.value, label: t(m.labelKey) }))} onChange={(v) => update({ paymentMode: v as PaymentMode })} />
        </div>
        {(fxEnabled || isForeign) && (
          <div className="grid grid-cols-2 gap-3">
            <Select searchable label="Payment Currency" value={currencyCode} options={PAY_CURRENCIES} onChange={(c) => {
              update({ currencyCode: c, exchangeRate: '' });
            }} />
            {isForeign && !isSameForeignBank ? (
              <Input label={`Exchange Rate (1 ${currencyCode} = PKR)`} value={exchangeRate} onChange={(e) => update({ exchangeRate: e.target.value })} placeholder="e.g. 280.00" isMono />
            ) : (
              <Input label="FX Settlement" value={isSameForeignBank ? `Moving-avg ${currencyCode} bank rate` : 'Base currency (PKR)'} disabled readOnly />
            )}
          </div>
        )}
        <Select label={t('payment.whtRate')} value={whtPreset} options={WHT_PRESETS.map((p) => ({ value: p.value, label: t(p.labelKey) }))} onChange={handlePresetChange} />
        <div className="grid grid-cols-2 gap-3">
          <Input id="vp-cash" label={isForeign ? `Cash / Bank Payout (${currencyCode})` : t('payment.cashBankPayout')} value={cashMajor} onChange={(e) => update({ cashMajor: e.target.value })} isMono required />
          <Input id="vp-wht" label={t('payment.taxWithheld')} value={whtMajor} onChange={(e) => update({ whtMajor: e.target.value })} isMono />
        </div>
        <div className="flex items-center justify-between rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-sm dark:border-white/10 dark:bg-white/5">
          <span className="text-zinc-600 dark:text-zinc-300">{t('payment.formula')}</span>
          <div className="text-end">
            <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{formatDisplayCurrency(totalSettled, displayPrefix)}</span>
            {basePreview !== null && <p className="font-mono-num text-[11px] text-zinc-500">≈ {formatDisplayCurrency(basePreview, currencyPrefix)}</p>}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {isCash ? (
            <Input id="vp-from" label={t('payment.payFrom')} value={t('payment.cashInHand')} disabled readOnly />
          ) : (
            <Select label={t('payment.payFrom')} value={validBankCode} placeholder={t('payment.payFromPlaceholder')} options={bankOptions} onChange={value => update({ bankCode: value })} />
          )}
          <Select label={t('payment.allocation')} value={allocationMode} options={MODE_OPTIONS.map((m) => ({ value: m.value, label: t(m.labelKey) }))} onChange={(v) => update({ allocationMode: v as TrancheAllocationMode })} />
        </div>
        <Input id="vp-notes" label={t('payment.notesLabel')} value={notes} onChange={(e) => update({ notes: e.target.value })} placeholder={t('payment.notesPlaceholder')} />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button {...postButtonProps} variant="primary" disabled={payMutation.isPending}>
            {payMutation.isPending ? t('common:states.posting') : t('actions.postPayment')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
