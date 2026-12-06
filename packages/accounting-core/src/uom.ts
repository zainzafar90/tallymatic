import { AccountingValidationError } from './errors.js';

export function convertQtyToBaseUnits(qty: number, conversionFactor: number): number {
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new AccountingValidationError('Quantity must be strictly positive', 'INVALID_QTY');
  }

  if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) {
    throw new AccountingValidationError('UOM conversion factor must be strictly positive', 'INVALID_UOM_FACTOR');
  }

  const qtyScaled = BigInt(Math.round(qty * 10_000));
  const factorScaled = BigInt(Math.round(conversionFactor * 1_000_000));
  const baseScaled = (qtyScaled * factorScaled + 500_000n) / 1_000_000n;

  if (baseScaled <= 0n) {
    throw new AccountingValidationError('Converted base quantity rounds to zero', 'INVALID_BASE_QTY');
  }

  return Number(baseScaled) / 10_000;
}

export function convertBaseToUomQty(baseQty: number, conversionFactor: number): number {
  if (!Number.isFinite(conversionFactor) || conversionFactor <= 0) {
    throw new AccountingValidationError('UOM conversion factor must be strictly positive', 'INVALID_UOM_FACTOR');
  }

  return Math.round((baseQty / conversionFactor) * 10_000) / 10_000;
}
