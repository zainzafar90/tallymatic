import { describe, expect, it } from 'vitest';
import { CASH_ACCOUNT_CODE, bankOnlyAccounts, resolvePayAccount } from './payment-method-account';

describe('resolvePayAccount', () => {
  it('maps cash to the cash account whatever bank is picked', () => {
    expect(resolvePayAccount('cash', '')).toBe(CASH_ACCOUNT_CODE);
    expect(resolvePayAccount('cash', '230902')).toBe(CASH_ACCOUNT_CODE);
  });

  it('leaves bank and cheque empty until a bank is chosen', () => {
    expect(resolvePayAccount('bank_transfer', '')).toBe('');
    expect(resolvePayAccount('cheque', '')).toBe('');
  });

  it('uses the chosen bank for bank and cheque', () => {
    expect(resolvePayAccount('bank_transfer', '230902')).toBe('230902');
    expect(resolvePayAccount('cheque', '230902')).toBe('230902');
  });
});

describe('bankOnlyAccounts', () => {
  it('drops the cash account', () => {
    const rows = [{ code: CASH_ACCOUNT_CODE }, { code: '230902' }];

    expect(bankOnlyAccounts(rows)).toEqual([{ code: '230902' }]);
  });
});
