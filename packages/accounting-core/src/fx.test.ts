import { describe, expect, it } from 'vitest';
import { computeFxRevaluationDeltaMinor, convertTxnToBaseMinor } from './fx.js';

describe('Multi-Currency FX exact integer conversion & revaluation', () => {
  it('converts foreign minor units to base minor units at 8dp precision', () => {
    expect(convertTxnToBaseMinor(100_000n, 278.5)).toBe(27_850_000n);
    expect(convertTxnToBaseMinor(100_000n, 282.125)).toBe(28_212_500n);
  });

  it('computes exact unrealized FX gain and loss deltas', () => {
    const gain = computeFxRevaluationDeltaMinor({
      foreignBalanceMinor: 100_000n,
      historicalBaseMinor: 27_850_000n,
      closingRate: 282.0,
    });

    expect(gain.revaluedBaseMinor).toBe(28_200_000n);
    expect(gain.gainLossMinor).toBe(350_000n);

    const loss = computeFxRevaluationDeltaMinor({
      foreignBalanceMinor: 100_000n,
      historicalBaseMinor: 27_850_000n,
      closingRate: 275.0,
    });

    expect(loss.gainLossMinor).toBe(-350_000n);
  });

  it('scales 0-decimal JPY and 3-decimal KWD accurately to 2-decimal PKR', () => {
    expect(convertTxnToBaseMinor(1_000n, 1.85, 0, 2)).toBe(185_000n);
    expect(convertTxnToBaseMinor(1_000n, 900.0, 3, 2)).toBe(90_000n);
  });

  it('computes liability revaluation gain/loss with correct credit sign', () => {
    const liabilityLoss = computeFxRevaluationDeltaMinor({
      foreignBalanceMinor: -100_000n,
      historicalBaseMinor: -27_500_000n,
      closingRate: 280.0,
    });

    expect(liabilityLoss.revaluedBaseMinor).toBe(-28_000_000n);
    expect(liabilityLoss.gainLossMinor).toBe(-500_000n);
  });
});
