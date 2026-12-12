import { describe, expect, it } from 'vitest';
import { checkLayerCharges } from './landed-cost-entry';

describe('Landed Cost distribution in Organization minor units', () => {
  it('requires all exact amounts, including explicit zeroes', () => {
    expect(checkLayerCharges('10', ['10', ''], 2)).toBeNull();
    expect(checkLayerCharges('10', ['11', '-1'], 2)).toBeNull();
    expect(checkLayerCharges('10', ['10', '0'], 2)?.balanced).toBe(true);
    expect(checkLayerCharges('0', ['0', '0'], 2)?.balanced).toBe(false);
  });

  it('matches the server conversion of each exact share', () => {
    expect(checkLayerCharges('1.505', ['1.003', '0.502'], 3)).toEqual({ expected: 1505n, assigned: 1505n, balanced: true });
    expect(checkLayerCharges('10', ['4.50', '5.50'], 0)).toEqual({ expected: 10n, assigned: 11n, balanced: false });
    expect(checkLayerCharges('90071992547409.93', ['90071992547409.92', '0.01'], 2)?.balanced).toBe(true);
  });
});
