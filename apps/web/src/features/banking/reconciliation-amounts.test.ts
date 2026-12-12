import { expect, it } from 'vitest';
import { reconciliationAmounts, reconciliationMoney } from './reconciliation-amounts';

it('compares statement amounts exactly at account precision', () => {
  const selected = [{ netMinor: '10000' }, { netMinor: '-20001' }];

  expect(reconciliationAmounts('10000', selected, '-0.001', 3)).toEqual({ balance: -1n, cleared: -1n, difference: 0n });
  expect(reconciliationAmounts('10000', selected, '-0.001', 2).balance).toBeNull();
  expect(reconciliationAmounts('0', [], '', 2).difference).toBeNull();
  expect(reconciliationAmounts('9007199254740992', [], '90071992547409.93', 2).difference).toBe(1n);
  expect(reconciliationMoney(-1n, 'KWD', 3)).toBe('KWD -0.001');
  expect(reconciliationMoney(123n, 'JPY', 0)).toBe('JPY 123');
});
