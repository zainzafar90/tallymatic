import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';

function isPartialProd(r: BillProdRow): boolean {
  if (!r.productId && !r.unitCost.trim()) {
    return false;
  }

  return !(r.productId && Number(r.qty) > 0 && Number(r.unitCost) > 0);
}

function isPartialExp(r: BillExpRow): boolean {
  if (!r.accountCode && !r.description.trim() && !r.amount.trim()) {
    return false;
  }

  return !(r.accountCode && r.description.trim() && Number(r.amount) > 0);
}

export function hasPartialBillRows(prods: BillProdRow[], exps: BillExpRow[]): boolean {
  return prods.some(isPartialProd) || exps.some(isPartialExp);
}
