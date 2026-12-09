import { describe, expect, it } from 'vitest';
import { defaultSettlement } from './default-settlement';

describe('defaultSettlement', () => {
  it('is cash with no customer', () => {
    expect(defaultSettlement({ customerId: '' })).toBe('now');
  });

  it('is cash for the walk-in customer', () => {
    expect(defaultSettlement({ customerId: 'c1', customerName: 'Cash Counter Walk-In' })).toBe('now');
  });

  it('is credit for a khata customer', () => {
    expect(defaultSettlement({ customerId: 'c2', customerName: 'Al-Madina Repair Lab' })).toBe('later');
  });

  it('is credit while the name is still loading', () => {
    expect(defaultSettlement({ customerId: 'c2' })).toBe('later');
  });

  it('matches common walk-in spellings', () => {
    expect(defaultSettlement({ customerId: 'c3', customerName: 'Walkin' })).toBe('now');
    expect(defaultSettlement({ customerId: 'c4', customerName: 'Cash Sale' })).toBe('now');
  });
});
