import type { PurchaseOrderDto } from './purchases.types';
import type { BillProdRow } from './supplier-bill-lines-section';

export function emptyBillProdRow(key: string): BillProdRow {
  return { key, productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', shelfExpiryDate: '' };
}

export function buildRowsFromPo(po: PurchaseOrderDto): BillProdRow[] {
  const openLines = po.lines.filter((l) => l.qtyOrdered > l.qtyBilled);
  const src = openLines.length > 0 ? openLines : po.lines;

  return src.map((l, idx) => ({
    key: `po-${po.id}-${idx}`,
    productId: l.productId,
    qty: String(Math.max(1, l.qtyOrdered - l.qtyBilled)),
    unitCost: String(l.unitCost),
    taxRatePct: '0',
    lotCode: '',
    warrantyDays: '90',
    shelfExpiryDate: '',
  }));
}
