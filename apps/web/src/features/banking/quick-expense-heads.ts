export const EXPENSE_HEAD_KEYS = ['rent', 'electricity', 'tea', 'courier', 'salaryAdvance', 'other'] as const;

export type ExpenseHeadKey = (typeof EXPENSE_HEAD_KEYS)[number];

export interface ExpenseAccountRef {
  code: string;
  name: string;
  category: string;
}

export interface ExpenseHeadOption {
  value: string;
  code: string;
  headKey: ExpenseHeadKey | null;
  accountName: string;
}

const HEAD_PATTERNS: Array<{ key: ExpenseHeadKey; pattern: RegExp | null }> = [
  { key: 'rent', pattern: /rent/i },
  { key: 'electricity', pattern: /electric|utilit/i },
  { key: 'tea', pattern: /tea|refresh/i },
  { key: 'courier', pattern: /courier|postage|freight/i },
  { key: 'salaryAdvance', pattern: /salary|advance/i },
  { key: 'other', pattern: null },
];

function isPostableExpense(account: ExpenseAccountRef): boolean {
  return account.category === 'expense' && !account.code.startsWith('51');
}

export function resolveExpenseHeadOptions(
  accounts: ExpenseAccountRef[],
  generalExpenseCode: string | null
): ExpenseHeadOption[] {
  const expenses = accounts.filter(isPostableExpense);
  const general = expenses.find((a) => a.code === generalExpenseCode);
  const heads = HEAD_PATTERNS.flatMap(({ key, pattern }): ExpenseHeadOption[] => {
    const matched = pattern ? expenses.find((a) => pattern.test(a.name)) : undefined;
    const target = matched ?? general;

    return target ? [{ value: `head:${key}`, code: target.code, headKey: key, accountName: target.name }] : [];
  });
  const extras = expenses.map(
    (a): ExpenseHeadOption => ({ value: `acct:${a.code}`, code: a.code, headKey: null, accountName: a.name })
  );

  return [...heads, ...extras];
}
