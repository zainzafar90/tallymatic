import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useDocumentDraft } from '../drafts/use-document-draft';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { BankingEntryFields } from './banking-entry-fields';
import { buildInitialEntryForm, isEntryFormComplete, type BankingEntryForm } from './banking-entry-form';
import { useBankingMutations } from './banking.queries';
import type { BankingOverviewDto } from './banking.types';
import { apiErrorMessage } from '../../app/api-error-message';

export type BankingDrawerMode = 'pdc' | 'transfer' | 'expense' | 'receipt' | 'contra';

const draftKind = {
  expense: 'bank_payment', receipt: 'bank_receipt', transfer: 'transfer', contra: null, pdc: null,
} as const;

export interface BankingActionDrawerProps {
  isOpen: boolean;
  mode: BankingDrawerMode;
  data: BankingOverviewDto;
  onClose: () => void;
}

export function BankingActionDrawer({ isOpen, mode, data, onClose }: BankingActionDrawerProps) {
  const { t } = useTranslation(['banking', 'common']);
  const [form, setForm] = useState<BankingEntryForm>(() => buildInitialEntryForm(data));

  const mutations = useBankingMutations();
  const isBusy =
    mutations.createPdc.isPending ||
    mutations.transfer.isPending ||
    mutations.voucher.isPending ||
    mutations.contra.isPending;

  function updateField<K extends keyof BankingEntryForm>(key: K, value: BankingEntryForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const drafts = useDocumentDraft();
  const kind = draftKind[mode];
  const fromCcy = (data.bankAccounts.find((b) => b.code === form.fromCode)?.currencyCode ?? 'PKR').toUpperCase();
  const toCcy = (data.bankAccounts.find((b) => b.code === form.toCode)?.currencyCode ?? 'PKR').toUpperCase();
  const dualForeignBlocked = mode === 'transfer' && fromCcy !== 'PKR' && toCcy !== 'PKR' && fromCcy !== toCcy;
  const canSave = isEntryFormComplete(mode, form) && !dualForeignBlocked && !isBusy && !drafts.open;
  const { formProps, postButtonProps } = usePostingForm(() => handlePost());

  async function handlePost() {
    if (!canSave) {
      return;
    }

    try {
      if (mode === 'pdc') {
        const res = await mutations.createPdc.mutateAsync({
          direction: form.direction,
          partyId: form.direction === 'PDCR' ? form.customerId : form.supplierId,
          bankAccountCode: form.fromCode,
          issuingBankName: form.issuingBank,
          chequeNumber: form.chequeNumber,
          chequeDate: form.entryDate,
          depositDate: form.depositDate,
          amountMajor: form.amount,
        });

        toast.success(t('banking:drawer.pdcSaved', { chequeNumber: res.pdc.chequeNumber }));
      } else if (mode === 'transfer') {
        const res = await mutations.transfer.mutateAsync({
          transferDate: form.entryDate, draft: drafts.source,
          fromAccountCode: form.fromCode,
          toAccountCode: form.toCode,
          amountMajor: form.amount,
          exchangeRate: form.exchangeRate.trim() || undefined,
          memo: form.memo || undefined,
        });

        toast.success(t('banking:drawer.transferSaved', { voucherNo: res.transfer.voucherNo }));
      } else if (mode === 'expense' || mode === 'receipt') {
        const res = await mutations.voucher.mutateAsync({
          docType: mode === 'receipt' ? 'ER' : 'EP',
          voucherDate: form.entryDate, draft: drafts.source,
          bankAccountCode: form.fromCode,
          offsetAccountCode: form.offsetCode,
          amountMajor: form.amount,
          memo: form.memo || (mode === 'receipt' ? 'Other receipt' : 'Business expense'),
        });
        const savedKey = mode === 'receipt' ? 'banking:drawer.receiptSaved' : 'banking:drawer.expenseSaved';

        toast.success(t(savedKey, { voucherNo: res.voucher.voucherNo }));
      } else {
        const res = await mutations.contra.mutateAsync({
          contraDate: form.entryDate,
          customerId: form.customerId,
          supplierId: form.supplierId,
          amountMajor: form.amount,
          memo: form.memo || undefined,
        });

        toast.success(t('banking:drawer.contraSaved', { voucherNo: res.contra.voucherNo }));
      }

      setForm((prev) => ({ ...prev, amount: '', exchangeRate: '', chequeNumber: '', memo: '' }));
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog isOpen={isOpen} title={t(`banking:drawer.titles.${mode}`)} size="md" onClose={onClose}>
      {kind && (
        <div className="mb-4">
          <DocumentDraftPanel
            state={drafts}
            disabled={isBusy}
            payload={{
              kind, entryDate: form.entryDate, fromCode: form.fromCode, toCode: form.toCode, offsetCode: form.offsetCode,
              amount: form.amount, exchangeRate: form.exchangeRate, memo: form.memo,
            }}
            onRestore={({ payload, template }) => {
              if (payload.kind !== kind) {
                throw new Error('Unexpected Banking document');
              }

              setForm({ ...buildInitialEntryForm(data), ...payload, entryDate: template ? data.today : payload.entryDate });
            }}
          />
        </div>
      )}
      <form {...formProps} className="space-y-4">
        <BankingEntryFields mode={mode} data={data} form={form} onChange={updateField} />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button {...postButtonProps} disabled={!canSave}>
            {isBusy ? t('common:states.saving') : t('common:actions.save')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
