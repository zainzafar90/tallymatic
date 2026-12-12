import { splitPosDiscount } from '@tezaccount/accounting-core';
import type { TezAccountTx } from '@tezaccount/db';
import { minorStringToBigInt, mulQtyMinor, toMinor, type MinorUnits } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { lookupCustomerPriceOverridesTx } from '../inventory/price-lists-helpers.js';
import type { InvoiceLineRequest } from '../sales/invoice-line-builder.js';

interface PosDiscountInput {
  organizationId: string;
  customerId: string;
  priceListId?: string | null;
  discountType?: 'pct' | 'amount';
  discountValue?: number;
  lines: InvoiceLineRequest[];
  salePricesByProductId: Map<string, MinorUnits>;
}

function lineGrossMinor(
  line: InvoiceLineRequest,
  fallbackPriceMinor: MinorUnits
): MinorUnits {
  let unitMinor = fallbackPriceMinor;

  if (line.unitPriceMinor !== undefined) {
    unitMinor = minorStringToBigInt(line.unitPriceMinor);
  } else if (line.unitPriceMajor !== undefined) {
    unitMinor = toMinor(line.unitPriceMajor);
  }

  return mulQtyMinor(line.qty, unitMinor);
}

export async function applyPosCartDiscountTx(
  tx: TezAccountTx,
  input: PosDiscountInput
): Promise<InvoiceLineRequest[]> {
  const value = input.discountValue ?? 0;

  if (value <= 0) {
    return input.lines;
  }

  if (input.discountType === 'pct') {
    if (value > 100) {
      throw new DomainError('POS discount percentage cannot exceed 100%', 400, 'INVALID_DISCOUNT');
    }

    return input.lines.map((l) => ({ ...l, discountPct: value }));
  }

  const overrides = await lookupCustomerPriceOverridesTx(
    tx,
    input.organizationId,
    input.customerId,
    input.lines.map((l) => l.productId),
    input.priceListId
  );
  const discountTotalMinor = toMinor(String(value));
  const grosses = input.lines.map((line) => {
    const tier = overrides.get(line.productId);
    const baseRate = tier ? tier.customPriceMinor : (input.salePricesByProductId.get(line.productId) ?? 0n);
    const scaled = line.packFactor ? mulQtyMinor(line.packFactor, baseRate) : baseRate;
    const fallback = !tier && line.packCataloguePriceMinor !== undefined ? line.packCataloguePriceMinor : scaled;

    return lineGrossMinor(line, fallback);
  });
  const totalGross = grosses.reduce((acc, g) => acc + g, 0n);

  if (discountTotalMinor > totalGross) {
    throw new DomainError('POS discount cannot exceed cart subtotal', 400, 'DISCOUNT_EXCEEDS_SUBTOTAL');
  }

  if (totalGross === 0n) {
    return input.lines;
  }

  const allocations = splitPosDiscount(discountTotalMinor, grosses);

  return input.lines.map((line, idx) => ({
    ...line,
    discountMinor: (allocations[idx] ?? 0n).toString(),
  }));
}
