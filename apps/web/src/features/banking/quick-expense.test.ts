import { describe, expect, it } from 'vitest';
import { buildExpenseVoucher, canPostExpense, isExpenseAmountValid } from './quick-expense-form';
import { resolveExpenseHeadOptions } from './quick-expense-heads';

const accounts = [
  { code: 'A1', name: 'Shop Rent & Utilities', category: 'expense' },
  { code: 'A2', name: 'Office Machine Maintenance', category: 'expense' },
  { code: '51C1', name: 'Cost of Goods Sold', category: 'expense' },
  { code: 'I1', name: 'Sales', category: 'income' },
];

describe('expense heads', () => {
  it('maps matching heads and falls back to the general expense account', () => {
    const options = resolveExpenseHeadOptions(accounts, 'A1');
    const byValue = Object.fromEntries(options.map((o) => [o.value, o.code]));

    expect(byValue['head:rent']).toBe('A1');
    expect(byValue['head:courier']).toBe('A1');
    expect(byValue['head:other']).toBe('A1');
  });

  it('lists only expense accounts outside cost of sales as extras', () => {
    const extras = resolveExpenseHeadOptions(accounts, 'A1').filter((o) => o.headKey === null);

    expect(extras.map((o) => o.code)).toEqual(['A1', 'A2']);
  });

  it('drops heads that have no nominal and no general fallback', () => {
    expect(resolveExpenseHeadOptions([], null)).toEqual([]);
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
