import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { BankingEntryFields } from './banking-entry-fields';
import { buildInitialEntryForm, type BankingEntryForm } from './banking-entry-form';
import { useBankingMutations } from './banking.queries';
import type { BankingOverviewDto } from './banking.types';
import { apiErrorMessage } from '../../app/api-error-message';

export type BankingDrawerMode = 'pdc' | 'transfer' | 'expense' | 'receipt' | 'contra';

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

  const targetCategory = mode === 'receipt' ? 'income' : 'expense';

  function updateField<K extends keyof BankingEntryForm>(key: K, value: BankingEntryForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  useEffect(() => {
    const firstMatch = data.expenseAccounts.find((a) => a.category === targetCategory)?.code ?? '';

    setForm((prev) => ({ ...prev, offsetCode: firstMatch, entryDate: data.today, depositDate: data.today }));
  }, [mode, data.expenseAccounts, data.today, targetCategory]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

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
          transferDate: form.entryDate,
          fromAccountCode: form.fromCode,
          toAccountCode: form.toCode,
          amountMajor: form.amount,
          memo: form.memo || undefined,
        });

        toast.success(t('banking:drawer.transferSaved', { voucherNo: res.transfer.voucherNo }));
      } else if (mode === 'expense' || mode === 'receipt') {
        const res = await mutations.voucher.mutateAsync({
          docType: mode === 'receipt' ? 'ER' : 'EP',
          voucherDate: form.entryDate,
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

      setForm((prev) => ({ ...prev, amount: '', chequeNumber: '', memo: '' }));
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog isOpen={isOpen} title={t(`banking:drawer.titles.${mode}`)} size="md" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <BankingEntryFields mode={mode} data={data} form={form} onChange={updateField} />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={isBusy}>
            {isBusy ? t('common:states.saving') : t('common:actions.save')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
