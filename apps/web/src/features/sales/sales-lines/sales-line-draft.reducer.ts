import type { SearchProductHit } from '../../masters/masters-search.api';

export interface SalesDraftLine {
  key: string;
  productId: string;
  lotId: string;
  businessUnitId: string;
  qty: string;
  unitPrice: string;
  discountPct: string;
  taxRatePct: string;
}

export function createEmptySalesLine(seed?: string): SalesDraftLine {
  return {
    key: seed ?? `sl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    productId: '',
    lotId: '',
    businessUnitId: '',
    qty: '1',
    unitPrice: '',
    discountPct: '',
    taxRatePct: '0',
  };
}

export function computeSalesDraftTotals(
  lines: readonly SalesDraftLine[],
  selectedProducts: ReadonlyMap<string, Pick<SearchProductHit, 'salePrice'>>,
  defaultCustomerDiscountPct = 0
): { lineTotals: number[]; totalQty: number; estimatedTotal: number } {
  let totalQty = 0;
  let totalMinor = 0;
  const lineTotals = lines.map((line) => {
    const qty = Math.max(0, Number(line.qty) || 0);

    if (!line.productId || qty <= 0) {
      return 0;
    }

    const rate = line.unitPrice.trim()
      ? Math.max(0, Number(line.unitPrice) || 0)
      : (selectedProducts.get(line.productId)?.salePrice ?? 0);
    const discPct = line.discountPct.trim() ? Number(line.discountPct) || 0 : defaultCustomerDiscountPct;
    const taxPct = Number(line.taxRatePct) || 0;
    const grossMinor = Math.round(qty * Math.round(rate * 100));
    const afterDiscMinor = Math.round(grossMinor * (1 - discPct / 100));
    const lineMinor = Math.max(0, afterDiscMinor + Math.round(afterDiscMinor * (taxPct / 100)));

    totalQty += qty;
    totalMinor += lineMinor;

    return lineMinor / 100;
  });

  return { lineTotals, totalQty, estimatedTotal: totalMinor / 100 };
}
