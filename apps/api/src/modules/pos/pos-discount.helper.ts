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

  const qtyScaled = BigInt(Math.round(line.qty * 10_000));

  return (unitMinor * qtyScaled + 5_000n) / 10_000n;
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

  const allocations = grosses.map((g) => (discountTotalMinor * g) / totalGross);
  const remainders = grosses.map((g, idx) => ({
    idx,
    rem: (discountTotalMinor * g) % totalGross,
  }));
  let leftover = discountTotalMinor - allocations.reduce((acc, a) => acc + a, 0n);

  remainders.sort((a, b) => {
    if (b.rem !== a.rem) {
      return b.rem > a.rem ? 1 : -1;
    }

    return a.idx - b.idx;
  });

  for (const item of remainders) {
    if (leftover <= 0n) {
      break;
    }

    const gross = grosses[item.idx] ?? 0n;
    const cur = allocations[item.idx] ?? 0n;

    if (cur < gross) {
      allocations[item.idx] = cur + 1n;
      leftover -= 1n;
    }
  }

  return input.lines.map((line, idx) => ({
    ...line,
    discountMinor: (allocations[idx] ?? 0n).toString(),
  }));
}
