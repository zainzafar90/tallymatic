import { describe, expect, it } from 'vitest';
import { summariseImportTotals } from './octal-import-totals.helper';

describe('summariseImportTotals', () => {
  it('sums debit and credit exactly for opening balances', () => {
    const csv = 'accountCode,debit,credit,memo\n230901,"1,000.10",0,Cash\n310201,0,1000.10,Equity';

    expect(summariseImportTotals('opening_balances', csv)).toBe('Dr 1,000.10 / Cr 1,000.10');
  });

  it('sums the amount column for party openings', () => {
    const csv = 'accountNumber,amount,dueDate,divisionCode\nCUS-1,75000,2026-12-15,MOB\nCUS-2,0.30,2026-12-15,MOB';

    expect(summariseImportTotals('customer_opening_balances', csv)).toBe('Total 75,000.30');
  });

  it('returns null for datasets without money totals', () => {
    expect(summariseImportTotals('customers', 'accountNo,customerName\nC1,A')).toBeNull();
  });

  it('returns null on malformed amounts instead of guessing', () => {
    expect(summariseImportTotals('opening_balances', 'accountCode,debit,credit\n1,abc,0')).toBeNull();
  });
});
