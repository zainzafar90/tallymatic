import { useRef, useState, type FormEvent } from 'react';
import { CURRENCIES_148 } from '@tallymatic/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { categoryLabel } from './accounting-labels';
import type { AccountSectionDto } from './accounts.api';
import { useAccountMutations } from './accounts.queries';
import { apiErrorMessage } from '../../app/api-error-message';

const CURRENCY_OPTIONS = CURRENCIES_148.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }));

export interface EditableAccountSeed {
  id: string;
  code: string;
  name: string;
  sectionId: string;
  currencyCode?: string;
  isBankOrCash: boolean;
  allowPaymentReceipt: boolean;
  allowOverdraft: boolean;
  bankName: string | null;
  bankAccountNo: string | null;
  iban: string | null;
  isSystemAccount: boolean;
  status: string;
}

export interface AccountFormDrawerProps {
  isOpen: boolean;
  sections: AccountSectionDto[];
  defaultSectionId?: string;
  suggestedCode?: string;
  isBankOnly?: boolean;
  today: string;
  editing?: EditableAccountSeed | null;
  onClose: () => void;
}

export function AccountFormDrawer({
  isOpen, sections, defaultSectionId, suggestedCode = '', isBankOnly = false, today, editing, onClose,
}: AccountFormDrawerProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const isEdit = Boolean(editing);
  const fxEnabled = Boolean(useSmartSettings().data?.modules.fx);
  const mutations = useAccountMutations();
  const idemKeyRef = useRef(crypto.randomUUID());

  const [code, setCode] = useState(editing?.code ?? suggestedCode);
  const [name, setName] = useState(editing?.name ?? '');
  const [sectionId, setSectionId] = useState(editing?.sectionId ?? defaultSectionId ?? sections[0]?.id ?? '');
  const [currencyCode, setCurrencyCode] = useState(editing?.currencyCode ?? 'PKR');
  const [isBankOrCash, setIsBankOrCash] = useState(editing?.isBankOrCash ?? isBankOnly);
  const [bankName, setBankName] = useState(editing?.bankName ?? '');
  const [bankAccountNo, setBankAccountNo] = useState(editing?.bankAccountNo ?? '');
  const [iban, setIban] = useState(editing?.iban ?? '');
  const [allowOverdraft, setAllowOverdraft] = useState(editing?.allowOverdraft ?? false);
  const [openingBalance, setOpeningBalance] = useState('');
  const [openingExchangeRate, setOpeningExchangeRate] = useState('');
  const [openingDate, setOpeningDate] = useState(today);
  const [status, setStatus] = useState<'active' | 'inactive'>(editing?.status === 'inactive' ? 'inactive' : 'active');

  const selectedSection = sections.find((s) => s.id === sectionId);
  const isAssetSection = selectedSection?.category === 'asset';
  const showBankFields = isEdit
    ? Boolean(editing?.isBankOrCash)
    : isBankOnly || selectedSection?.code === '2309' || (isAssetSection && isBankOrCash);
  const isBusy = mutations.createAccount.isPending || mutations.updateAccount.isPending;

  function handleSectionChange(nextId: string) {
    setSectionId(nextId);
    const nextSec = sections.find((s) => s.id === nextId);

    if (nextSec?.category !== 'asset') {
      setIsBankOrCash(false);
    }
  }
  const createTitle = isBankOnly ? t('form.addBank') : t('form.addAccount');
  const drawerTitle = isEdit ? t('form.editTitle', { code: editing?.code }) : createTitle;
  const submitIdleLabel = isEdit ? t('common:actions.saveChanges') : t('form.createSubmit');
  const submitLabel = isBusy ? t('common:states.saving') : submitIdleLabel;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (isBusy) {
      return;
    }

    try {
      if (isEdit && editing) {
        await mutations.updateAccount.mutateAsync({
          accountId: editing.id,
          payload: {
            name: name.trim(), allowOverdraft: showBankFields ? allowOverdraft : undefined,
            bankName: showBankFields ? (bankName.trim() || null) : undefined,
            bankAccountNo: showBankFields ? (bankAccountNo.trim() || null) : undefined,
            iban: showBankFields ? (iban.trim() || null) : undefined,
            status: editing.isSystemAccount ? undefined : status,
          },
        });
        toast.success(t('form.updated', { code: editing.code }));
      } else {
        const cleanedOpening = openingBalance.replace(/,/g, '').trim();
        const acctCurrency = showBankFields && fxEnabled ? currencyCode : 'PKR';

        await mutations.createAccount.mutateAsync({
          code: code.trim(), name: name.trim(), sectionId, currencyCode: acctCurrency,
          isBankOrCash: showBankFields, allowPaymentReceipt: showBankFields,
          allowOverdraft: showBankFields ? allowOverdraft : false,
          bankName: showBankFields && bankName.trim() ? bankName.trim() : undefined,
          bankAccountNo: showBankFields && bankAccountNo.trim() ? bankAccountNo.trim() : undefined,
          iban: showBankFields && iban.trim() ? iban.trim() : undefined,
          openingBalanceMajor: cleanedOpening || undefined,
          openingExchangeRate: cleanedOpening && acctCurrency !== 'PKR' && openingExchangeRate.trim() ? openingExchangeRate.trim() : undefined,
          openingDate: cleanedOpening ? openingDate : undefined, idempotencyKey: idemKeyRef.current,
        });
        idemKeyRef.current = crypto.randomUUID();
        toast.success(t('form.created', { code: code.trim(), name: name.trim() }));
      }

      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      onClose={onClose}
      title={drawerTitle}
      subtitle={isEdit ? t('form.editSubtitle') : t('form.createSubtitle')}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label={t('form.code')} value={code} onChange={(e) => setCode(e.target.value)} disabled={isEdit} placeholder={t('form.codePlaceholder')} required />
          <Input label={t('form.name')} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('form.namePlaceholder')} required />
        </div>

        {!isEdit && !isBankOnly && (
          <Select
            label={t('form.section')}
            value={sectionId}
            options={sections.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}`, description: categoryLabel(t, s.category) }))}
            onChange={handleSectionChange}
          />
        )}

        {!isEdit && !isBankOnly && selectedSection?.category === 'asset' && selectedSection.code !== '2309' && (
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" checked={isBankOrCash} onChange={(e) => setIsBankOrCash(e.target.checked)} className="size-4 accent-emerald-600" />
            <span>{t('form.enableBank')}</span>
          </label>
        )}

        {showBankFields && (
          <div className="space-y-3 rounded-lg border border-zinc-950/10 bg-zinc-50 p-3 dark:border-white/10 dark:bg-white/[3%]">
            {!isEdit && fxEnabled && (
              <Select searchable label="Account Currency" value={currencyCode} options={CURRENCY_OPTIONS} onChange={setCurrencyCode} />
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label={t('form.bankName')} value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder={t('form.bankPlaceholder')} />
              <Input label={t('form.accountNo')} value={bankAccountNo} onChange={(e) => setBankAccountNo(e.target.value)} placeholder="0281-0104455123" />
            </div>
            <Input label={t('form.ibanLabel')} value={iban} onChange={(e) => setIban(e.target.value)} placeholder="PK36MEZN0002810104455123" />
            <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
              <div>
                <p className="text-xs font-semibold text-zinc-900 dark:text-white">{t('form.overdraft')}</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('form.overdraftHelp')}</p>
              </div>
              <input type="checkbox" checked={allowOverdraft} onChange={(e) => setAllowOverdraft(e.target.checked)} className="size-4 shrink-0 accent-emerald-600" />
            </label>
          </div>
        )}

        {!isEdit && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label={showBankFields && fxEnabled && currencyCode !== 'PKR' ? `Opening Balance (${currencyCode}, Optional)` : t('form.openingBalance')}
                inputMode="decimal" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} placeholder="0.00"
              />
              <Input label={t('form.openingDate')} type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
            </div>
            {showBankFields && fxEnabled && currencyCode !== 'PKR' && openingBalance.trim() !== '' && (
              <Input
                label={`Opening Exchange Rate (1 ${currencyCode} = PKR)`}
                inputMode="decimal" value={openingExchangeRate} onChange={(e) => setOpeningExchangeRate(e.target.value)} placeholder="e.g. 280.0000" isMono
              />
            )}
          </div>
        )}

        {isEdit && editing && !editing.isSystemAccount && (
          <Select
            label={t('form.status')}
            value={status}
            options={[{ value: 'active', label: t('common:status.active') }, { value: 'inactive', label: t('form.inactiveOption') }]}
            onChange={(val) => setStatus(val as 'active' | 'inactive')}
          />
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" variant="primary" size="sm" disabled={isBusy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
