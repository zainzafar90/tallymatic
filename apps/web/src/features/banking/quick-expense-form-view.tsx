import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import type { BankingOverviewDto } from './banking.types';
import { buildExpenseVoucher, canPostExpense, type QuickExpenseDraft } from './quick-expense-form';
import { resolveExpenseHeadOptions } from './quick-expense-heads';
import { useQuickExpenseMutation } from './quick-expense.queries';

export interface QuickExpenseFormProps {
  data: BankingOverviewDto;
  onClose: () => void;
}

export function QuickExpenseForm({ data, onClose }: QuickExpenseFormProps) {
  const { t } = useTranslation(['banking', 'common']);
  const mutation = useQuickExpenseMutation();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<QuickExpenseDraft>({
    amount: '',
    paidFromCode: data.defaults.cashAccountCode ?? '',
    headValue: '',
    note: '',
  });
  const heads = useMemo(
    () => resolveExpenseHeadOptions(data.expenseAccounts, data.defaults.generalExpenseCode),
    [data.expenseAccounts, data.defaults.generalExpenseCode]
  );
  const selected = heads.find((h) => h.value === draft.headValue);
  const headLabel = selected?.headKey ? t(`banking:quickExpense.heads.${selected.headKey}`) : (selected?.accountName ?? '');
  const canSave = canPostExpense(draft, selected?.code ?? null) && !mutation.isPending;
  const { formProps, postButtonProps } = usePostingForm(() => void handlePost());

  function update<K extends keyof QuickExpenseDraft>(key: K, value: QuickExpenseDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  async function handlePost() {
    if (!canSave || !selected) {
      return;
    }

    try {
      const payload = buildExpenseVoucher({ draft, offsetCode: selected.code, headLabel, today: data.today });
      const res = await mutation.mutateAsync({ payload, idempotencyKey });

      toast.success(t('banking:drawer.expenseSaved', { voucherNo: res.voucher.voucherNo }));
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <form {...formProps} className="space-y-4">
      <Input
        id="quick-expense-amount"
        label={t('banking:quickExpense.amount')}
        value={draft.amount}
        inputMode="decimal"
        onChange={(e) => update('amount', e.target.value)}
        isMono
        autoFocus
        required
      />
      <Select
        label={t('banking:quickExpense.paidFrom')}
        value={draft.paidFromCode}
        options={data.bankAccounts.map((b) => ({ value: b.code, label: b.name }))}
        onChange={(v) => update('paidFromCode', v)}
      />
      {!data.defaults.cashAccountCode && (
        <p className="text-xs text-amber-700 dark:text-amber-300">{t('banking:quickExpense.noCash')}</p>
      )}
      <Select
        searchable
        label={t('banking:quickExpense.expenseHead')}
        placeholder={t('banking:quickExpense.chooseHead')}
        value={draft.headValue}
        options={heads.map((h) => ({
          value: h.value,
          label: h.headKey ? t(`banking:quickExpense.heads.${h.headKey}`) : h.accountName,
        }))}
        onChange={(v) => update('headValue', v)}
      />
      <Input
        id="quick-expense-note"
        label={t('banking:quickExpense.note')}
        value={draft.note}
        onChange={(e) => update('note', e.target.value)}
      />
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('banking:quickExpense.hint')}</p>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
        <Button {...postButtonProps} disabled={!canSave}>
          {mutation.isPending ? t('common:states.saving') : t('banking:quickExpense.post')}
        </Button>
      </div>
    </form>
  );
}
