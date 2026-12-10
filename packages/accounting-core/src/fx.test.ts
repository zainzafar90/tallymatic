import { describe, expect, it } from 'vitest';
import { formatExchangeRateScaled, parseExchangeRateScaled } from '@tezaccount/shared';
import {
  computeForeignBankRelief,
  computeFxRevaluationDeltaMinor,
  computeSettlementFxPlug,
  convertTxnToBaseMinor,
  splitForeignSlicesToBase,
} from './fx.js';

describe('Multi-Currency FX exact integer conversion & revaluation', () => {
  it('parses exact 8dp exchange rates without float drift and converts minor units', () => {
    const rate = parseExchangeRateScaled('278.12345678');

    expect(formatExchangeRateScaled(rate)).toBe('278.12345678');
    expect(convertTxnToBaseMinor(100_000n, '278.50000000')).toBe(27_850_000n);
    expect(convertTxnToBaseMinor(100_000n, '282.125')).toBe(28_212_500n);
    expect(convertTxnToBaseMinor(100_000_000n, '278.12345678')).toBe(27_812_345_678n);
  });

  it('computes exact unrealized FX gain and loss deltas', () => {
    const gain = computeFxRevaluationDeltaMinor({
      foreignBalanceMinor: 100_000n,
      historicalBaseMinor: 27_850_000n,
      closingRate: '282.00',
    });

    expect(gain.revaluedBaseMinor).toBe(28_200_000n);
    expect(gain.gainLossMinor).toBe(350_000n);

    const loss = computeFxRevaluationDeltaMinor({
      foreignBalanceMinor: 100_000n,
      historicalBaseMinor: 27_850_000n,
      closingRate: '275.00',
    });

    expect(loss.gainLossMinor).toBe(-350_000n);
  });

  it('scales 0-decimal JPY and 3-decimal KWD accurately to 2-decimal PKR', () => {
    expect(convertTxnToBaseMinor(1_000n, '1.85', 0, 2)).toBe(185_000n);
    expect(convertTxnToBaseMinor(1_000n, '900.0', 3, 2)).toBe(90_000n);
  });

  it('computes liability revaluation gain/loss with correct credit sign', () => {
    const liabilityLoss = computeFxRevaluationDeltaMinor({
      foreignBalanceMinor: -100_000n,
      historicalBaseMinor: -27_500_000n,
      closingRate: '280.0',
    });

    expect(liabilityLoss.revaluedBaseMinor).toBe(-28_000_000n);
    expect(liabilityLoss.gainLossMinor).toBe(-500_000n);
  });

  it('guarantees USD open = 0 implies PKR open = 0 across 1000 partial settlement paths', () => {
    let seed = 42_001;
    const nextInt = (max: number) => {
      seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;

      return (seed % max) + 1;
    };

    for (let trial = 0; trial < 1000; trial += 1) {
      const origTxn = BigInt(nextInt(500_000)) + 100n;
      const openRate = `${250 + nextInt(60)}.${String(nextInt(999_999)).padStart(6, '0')}`;
      const origBase = convertTxnToBaseMinor(origTxn, openRate);
      let remTxn = origTxn;
      let remBase = origBase;
      let totalSettledBase = 0n;
      let totalGain = 0n;
      let totalLoss = 0n;

      while (remTxn > 0n) {
        const chunk = remTxn <= 50n ? remTxn : BigInt(nextInt(Number(remTxn)));
        const payRate = `${240 + nextInt(80)}.${String(nextInt(999_999)).padStart(6, '0')}`;
        const payBase = convertTxnToBaseMinor(chunk, payRate);
        const step = computeSettlementFxPlug({
          settledTxnMinor: chunk,
          remainingTxnMinor: remTxn,
          remainingBaseMinor: remBase,
          settlementBaseMinor: payBase,
        });

        remTxn = step.remainingAfterTxnMinor;
        remBase = step.remainingAfterBaseMinor;
        totalSettledBase += payBase;
        totalGain += step.fxGainMinor;
        totalLoss += step.fxLossMinor;
      }

      expect(remTxn).toBe(0n);
      expect(remBase).toBe(0n);
      expect(origBase + totalLoss - totalGain).toBe(totalSettledBase);
    }
  });

  it('relieves foreign bank at moving-average carrying rate and zeroes out cleanly', () => {
    const first = computeForeignBankRelief({
      paidTxnMinor: 1_000_000n,
      bankBalanceTxnMinor: 5_000_000n,
      bankBalanceBaseMinor: 1_375_000_000n,
    });

    expect(first.relievedBaseMinor).toBe(275_000_000n);
    expect(first.remainingBankTxnMinor).toBe(4_000_000n);
    expect(first.remainingBankBaseMinor).toBe(1_100_000_000n);

    const closeOut = computeForeignBankRelief({
      paidTxnMinor: first.remainingBankTxnMinor,
      bankBalanceTxnMinor: first.remainingBankTxnMinor,
      bankBalanceBaseMinor: first.remainingBankBaseMinor,
    });

    expect(closeOut.relievedBaseMinor).toBe(1_100_000_000n);
    expect(closeOut.remainingBankTxnMinor).toBe(0n);
    expect(closeOut.remainingBankBaseMinor).toBe(0n);
  });

  it('splits foreign invoice slices into exact base total without rounding drift', () => {
    const split = splitForeignSlicesToBase(
      [
        { id: 'u1', txnMinor: 333n },
        { id: 'u2', txnMinor: 333n },
        { id: 'u3', txnMinor: 334n },
      ],
      278_501n
    );

    expect(split.reduce((s, r) => s + r.baseMinor, 0n)).toBe(278_501n);
  });
});
