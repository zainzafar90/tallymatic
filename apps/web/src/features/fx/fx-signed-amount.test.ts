import { describe, expect, it } from 'vitest';
import { isSignedNonZeroForeignAmount } from './fx-signed-amount';

describe('fx signed foreign amount', () => {
  it('accepts positive and overdrawn negative balances', () => {
    expect(['1250.5', '-300', '-0.0001'].every(isSignedNonZeroForeignAmount)).toBe(true);
  });

  it('rejects zero, blanks and malformed input', () => {
    expect(['', '0', '-0', '0.00', 'abc', '1e3', '1.23456', '--5'].some(isSignedNonZeroForeignAmount)).toBe(false);
  });
});
