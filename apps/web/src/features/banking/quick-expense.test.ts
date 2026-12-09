import { describe, expect, it } from 'vitest';
import { buildExpenseVoucher, canPostExpense, isExpenseAmountValid } from './quick-expense-form';
import { EXPENSE_HEAD_KEYS, resolveExpenseHeadOptions } from './quick-expense-heads';

const accounts = [
  { code: 'A1', name: 'Shop Rent & Utilities', category: 'expense' },
  { code: 'A2', name: 'Office Machine Maintenance', category: 'expense' },
  { code: '51C1', name: 'Cost of Goods Sold', category: 'expense' },
  { code: 'I1', name: 'Sales', category: 'income' },
];

describe('expense heads', () => {
  it('maps only heads that match a real nominal', () => {
    const options = resolveExpenseHeadOptions(accounts);
    const byValue = Object.fromEntries(options.map((o) => [o.value, o.code]));

    expect(byValue['head:rent']).toBe('A1');
    expect(byValue['head:electricity']).toBe('A1');
    expect(byValue['head:courier']).toBeUndefined();
    expect(byValue['head:tea']).toBeUndefined();
    expect(byValue['head:other']).toBeUndefined();
  });

  it('never offers a salary advance head or falls back to a general expense', () => {
    const options = resolveExpenseHeadOptions([...accounts, { code: 'S1', name: 'Salary Expense', category: 'expense' }]);

    expect(options.some((o) => o.value === 'head:salaryAdvance')).toBe(false);
    expect(EXPENSE_HEAD_KEYS).not.toContain('salaryAdvance');
  });

  it('lists every expense account outside cost of sales as an explicit pick', () => {
    const extras = resolveExpenseHeadOptions(accounts).filter((o) => o.headKey === null);

    expect(extras.map((o) => o.code)).toEqual(['A1', 'A2']);
  });

  it('offers nothing without expense nominals', () => {
    expect(resolveExpenseHeadOptions([])).toEqual([]);
  });
});

describe('quick expense form', () => {
  const draft = { amount: '1250.50', paidFromCode: 'CASH', headValue: 'head:rent', note: ' April ' };

  it('validates the amount as a positive decimal', () => {
    expect(['1250.50', '10', '0.5'].every(isExpenseAmountValid)).toBe(true);
    expect(['', '0', '-5', '1e3', '1.234', 'abc'].some(isExpenseAmountValid)).toBe(false);
  });

  it('needs an amount, a paid-from account and an expense head', () => {
    expect(canPostExpense(draft, 'A1')).toBe(true);
    expect(canPostExpense(draft, null)).toBe(false);
    expect(canPostExpense({ ...draft, paidFromCode: '' }, 'A1')).toBe(false);
  });

  it('builds an EP voucher with the head and note in the memo', () => {
    expect(buildExpenseVoucher({ draft, offsetCode: 'A1', headLabel: 'Rent', today: '2026-12-09' })).toEqual({
      docType: 'EP',
      voucherDate: '2026-12-09',
      bankAccountCode: 'CASH',
      offsetAccountCode: 'A1',
      amountMajor: '1250.50',
      memo: 'Rent: April',
    });
  });
});
