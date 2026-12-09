import type { PostCashVoucherInput } from '@tallymatic/shared';

export interface QuickExpenseDraft {
  amount: string;
  paidFromCode: string;
  headValue: string;
  note: string;
}

const AMOUNT_PATTERN = /^\d+(\.\d{1,2})?$/;

export function isExpenseAmountValid(amount: string): boolean {
  const trimmed = amount.trim();

  return AMOUNT_PATTERN.test(trimmed) && Number(trimmed) > 0;
}

export function canPostExpense(draft: QuickExpenseDraft, offsetCode: string | null): boolean {
  return isExpenseAmountValid(draft.amount) && draft.paidFromCode !== '' && Boolean(offsetCode);
}

export function buildExpenseVoucher(params: {
  draft: QuickExpenseDraft;
  offsetCode: string;
  headLabel: string;
  today: string;
}): PostCashVoucherInput {
  const note = params.draft.note.trim();

  return {
    docType: 'EP',
    voucherDate: params.today,
    bankAccountCode: params.draft.paidFromCode,
    offsetAccountCode: params.offsetCode,
    amountMajor: params.draft.amount.trim(),
    memo: (note ? `${params.headLabel}: ${note}` : params.headLabel).slice(0, 500),
  };
}
