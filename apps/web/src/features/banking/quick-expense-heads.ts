export const EXPENSE_HEAD_KEYS = ['rent', 'electricity', 'tea', 'courier', 'other'] as const;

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

const HEAD_PATTERNS: Array<{ key: ExpenseHeadKey; pattern: RegExp }> = [
  { key: 'rent', pattern: /rent/i },
  { key: 'electricity', pattern: /electric|utilit/i },
  { key: 'tea', pattern: /tea|refresh/i },
  { key: 'courier', pattern: /courier|postage|freight/i },
  { key: 'other', pattern: /misc|other/i },
];

function isPostableExpense(account: ExpenseAccountRef): boolean {
  return account.category === 'expense' && !account.code.startsWith('51');
}

export function resolveExpenseHeadOptions(accounts: ExpenseAccountRef[]): ExpenseHeadOption[] {
  const expenses = accounts.filter(isPostableExpense);
  const heads = HEAD_PATTERNS.flatMap(({ key, pattern }): ExpenseHeadOption[] => {
    const target = expenses.find((a) => pattern.test(a.name));

    return target ? [{ value: `head:${key}`, code: target.code, headKey: key, accountName: target.name }] : [];
  });
  const extras = expenses.map(
    (a): ExpenseHeadOption => ({ value: `acct:${a.code}`, code: a.code, headKey: null, accountName: a.name })
  );

  return [...heads, ...extras];
}
