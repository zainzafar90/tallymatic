import { toMinor, type MinorUnits } from '@tallymatic/shared';

export function perBaseUnitMinor(unitPriceMinor: MinorUnits, qtyUom: string, qtyBase: string): MinorUnits {
  const uomQty = toMinor(qtyUom, 4);
  const baseQty = toMinor(qtyBase, 4);

  if (baseQty <= 0n || uomQty === baseQty) {
    return unitPriceMinor;
  }

  return (unitPriceMinor * uomQty * 2n + baseQty) / (baseQty * 2n);
}
