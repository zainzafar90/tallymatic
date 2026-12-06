import { describe, expect, it } from 'vitest';
import { computeLayeredTax } from './tax-engine.js';

describe('computeLayeredTax (GST + ADT Non-Filer Further Tax + FED + WHT)', () => {
  it('omits ADT further tax for tax filers and applies it cleanly for non-filers', () => {
    const filer = computeLayeredTax({
      taxableOrGrossMinor: 100_000n,
      gstRateBps: 1800,
      adtNonFilerRateBps: 400,
      fedRateBps: 100,
      whtRateBps: 450,
      isPartyTaxFiler: true,
    });

    expect(filer.gstMinor).toBe(18_000n);
    expect(filer.adtFurtherTaxMinor).toBe(0n);
    expect(filer.fedMinor).toBe(1_000n);
    expect(filer.grossTotalMinor).toBe(119_000n);
    expect(filer.whtMinor).toBe(5_355n);
    expect(filer.netPayableAfterWhtMinor).toBe(113_645n);

    const nonFiler = computeLayeredTax({
      taxableOrGrossMinor: 100_000n,
      gstRateBps: 1800,
      adtNonFilerRateBps: 400,
      isPartyTaxFiler: false,
    });

    expect(nonFiler.gstMinor).toBe(18_000n);
    expect(nonFiler.adtFurtherTaxMinor).toBe(4_000n);
    expect(nonFiler.grossTotalMinor).toBe(122_000n);
  });

  it('backs out exact taxable value and tax components in tax-inclusive mode', () => {
    const res = computeLayeredTax({
      taxableOrGrossMinor: 122_000n,
      gstRateBps: 1800,
      adtNonFilerRateBps: 400,
      isPartyTaxFiler: false,
      taxInclusive: true,
    });

    expect(res.taxableMinor).toBe(100_000n);
    expect(res.gstMinor).toBe(18_000n);
    expect(res.adtFurtherTaxMinor).toBe(4_000n);
    expect(res.grossTotalMinor).toBe(122_000n);
  });

  it('never produces negative FED in tax-inclusive mode when fedRateBps is zero', () => {
    for (let gross = 1n; gross <= 250n; gross++) {
      const res = computeLayeredTax({
        taxableOrGrossMinor: gross,
        gstRateBps: 1800,
        adtNonFilerRateBps: 400,
        fedRateBps: 0,
        isPartyTaxFiler: false,
        taxInclusive: true,
      });

      expect(res.fedMinor).toBe(0n);
      expect(res.gstMinor).toBeGreaterThanOrEqual(0n);
      expect(res.adtFurtherTaxMinor).toBeGreaterThanOrEqual(0n);
      expect(res.taxableMinor + res.gstMinor + res.adtFurtherTaxMinor).toBe(gross);
    }
  });
});
