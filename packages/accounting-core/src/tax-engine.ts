import { mulBps, type MinorUnits } from '@tezaccount/shared';
import { AccountingValidationError } from './errors.js';

export interface LayeredTaxInput {
  taxableOrGrossMinor: MinorUnits;
  gstRateBps: number;
  adtNonFilerRateBps?: number;
  fedRateBps?: number;
  whtRateBps?: number;
  isPartyTaxFiler: boolean;
  taxInclusive?: boolean;
}

export interface LayeredTaxResult {
  taxableMinor: MinorUnits;
  gstMinor: MinorUnits;
  adtFurtherTaxMinor: MinorUnits;
  fedMinor: MinorUnits;
  totalIndirectTaxMinor: MinorUnits;
  grossTotalMinor: MinorUnits;
  whtMinor: MinorUnits;
  netPayableAfterWhtMinor: MinorUnits;
}

function apportionIndirectTax(
  totalTax: MinorUnits,
  gstBps: number,
  adtBps: number,
  fedBps: number
): { gstMinor: MinorUnits; adtFurtherTaxMinor: MinorUnits; fedMinor: MinorUnits } {
  const legs = [
    { key: 'gst' as const, bps: BigInt(gstBps) },
    { key: 'adt' as const, bps: BigInt(adtBps) },
    { key: 'fed' as const, bps: BigInt(fedBps) },
  ].filter((leg) => leg.bps > 0n);
  const totalBps = legs.reduce((acc, leg) => acc + leg.bps, 0n);

  if (totalBps === 0n || totalTax === 0n) {
    return { gstMinor: 0n, adtFurtherTaxMinor: 0n, fedMinor: 0n };
  }

  const shares = legs.map((leg) => {
    const numerator = totalTax * leg.bps;

    return { key: leg.key, amount: numerator / totalBps, rem: numerator % totalBps };
  });
  let leftover = totalTax - shares.reduce((acc, item) => acc + item.amount, 0n);

  shares.sort((a, b) => {
    if (b.rem > a.rem) {
      return 1;
    }

    if (b.rem < a.rem) {
      return -1;
    }

    return 0;
  });

  for (let i = 0; i < shares.length && leftover > 0n; i++) {
    const target = shares[i];

    if (target) {
      target.amount += 1n;
      leftover -= 1n;
    }
  }

  const byKey = new Map(shares.map((s) => [s.key, s.amount]));

  return {
    gstMinor: byKey.get('gst') ?? 0n,
    adtFurtherTaxMinor: byKey.get('adt') ?? 0n,
    fedMinor: byKey.get('fed') ?? 0n,
  };
}

export function computeLayeredTax(input: LayeredTaxInput): LayeredTaxResult {
  if (input.taxableOrGrossMinor < 0n) {
    throw new AccountingValidationError('Tax base amount cannot be negative', 'NEGATIVE_TAX_BASE');
  }

  const gstBps = Math.max(0, Math.round(input.gstRateBps));
  const adtBps = input.isPartyTaxFiler ? 0 : Math.max(0, Math.round(input.adtNonFilerRateBps ?? 0));
  const fedBps = Math.max(0, Math.round(input.fedRateBps ?? 0));
  const whtBps = Math.max(0, Math.round(input.whtRateBps ?? 0));
  const combinedIndirectBps = gstBps + adtBps + fedBps;

  let taxableMinor: MinorUnits;
  let gstMinor: MinorUnits;
  let adtFurtherTaxMinor: MinorUnits;
  let fedMinor: MinorUnits;

  if (input.taxInclusive && combinedIndirectBps > 0) {
    const denom = BigInt(10_000 + combinedIndirectBps);

    taxableMinor = (input.taxableOrGrossMinor * 10_000n + denom / 2n) / denom;
    const totalTax = input.taxableOrGrossMinor - taxableMinor;
    const apportioned = apportionIndirectTax(totalTax, gstBps, adtBps, fedBps);

    gstMinor = apportioned.gstMinor;
    adtFurtherTaxMinor = apportioned.adtFurtherTaxMinor;
    fedMinor = apportioned.fedMinor;
  } else {
    taxableMinor = input.taxableOrGrossMinor;
    gstMinor = gstBps > 0 ? mulBps(taxableMinor, gstBps) : 0n;
    adtFurtherTaxMinor = adtBps > 0 ? mulBps(taxableMinor, adtBps) : 0n;
    fedMinor = fedBps > 0 ? mulBps(taxableMinor, fedBps) : 0n;
  }

  const totalIndirectTaxMinor = gstMinor + adtFurtherTaxMinor + fedMinor;
  const grossTotalMinor = taxableMinor + totalIndirectTaxMinor;
  const whtMinor = whtBps > 0 ? mulBps(grossTotalMinor, whtBps) : 0n;
  const netPayableAfterWhtMinor = grossTotalMinor - whtMinor;

  return {
    taxableMinor,
    gstMinor,
    adtFurtherTaxMinor,
    fedMinor,
    totalIndirectTaxMinor,
    grossTotalMinor,
    whtMinor,
    netPayableAfterWhtMinor,
  };
}
