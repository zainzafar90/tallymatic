import { expect, it } from 'vitest';
import { journalDraftTotals } from './journal-draft-totals';

it('compares exact minor units and requires one positive amount per line', () => {
  const dr = (debit: string) => ({ debit, credit: '' });
  const cr = (credit: string) => ({ credit, debit: '' });

  expect(journalDraftTotals([dr('0.10'), dr('0.20'), cr('0.30')])).toEqual({ totalDr: 30n, totalCr: 30n, isBalanced: true });
  expect(journalDraftTotals([dr('90071992547410.11'), cr('90071992547410.12')]).isBalanced).toBe(false);
  expect(journalDraftTotals([dr('1'), cr('1.004')]).isBalanced).toBe(false);
  expect(journalDraftTotals([dr('1'), cr('1'), dr('')]).isBalanced).toBe(false);
  expect(journalDraftTotals([dr('1'), cr('1'), { debit: '2', credit: '2' }]).isBalanced).toBe(false);
  expect(journalDraftTotals([dr('-1'), cr('-1')]).isBalanced).toBe(false);
});
