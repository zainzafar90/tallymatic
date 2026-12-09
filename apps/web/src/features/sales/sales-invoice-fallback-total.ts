import type { SalesDraftLine } from './sales-lines/sales-line-draft.reducer';

export function sumDraftLinesTotal(lines: SalesDraftLine[], salePriceOf: (productId: string) => number): number {
  return lines.reduce((sum, line) => {
    const rate = line.unitPrice.trim() ? Number(line.unitPrice) : salePriceOf(line.productId);
    const net = (Number(line.qty) || 0) * rate * (1 - (Number(line.discountPct) || 0) / 100);

    return sum + Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
  }, 0);
}
