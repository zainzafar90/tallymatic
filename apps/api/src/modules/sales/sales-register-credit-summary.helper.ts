import { and, asc, eq, inArray } from 'drizzle-orm';
import { products, salesInvoiceLines, warehouses, type TezAccountTx } from '@tezaccount/db';
import { soldProductFields } from './sold-product-fields.js';

export interface SalesCreditLineSummaryItem {
  productCode: string;
  productName: string;
  qty: number;
}

export interface SalesCreditRowSummary {
  items: SalesCreditLineSummaryItem[];
  restockType: 'good_stock' | 'quarantine_claim' | 'mixed';
}

export async function loadSalesCreditSummariesTx(
  tx: TezAccountTx,
  organizationId: string,
  creditIds: string[]
): Promise<Map<string, SalesCreditRowSummary>> {
  const out = new Map<string, SalesCreditRowSummary>();

  if (creditIds.length === 0) {
    return out;
  }

  const rows = await tx
    .select({
      invoiceId: salesInvoiceLines.invoiceId,
      ...soldProductFields,
      qtyBase: salesInvoiceLines.qtyBase,
      warehouseType: warehouses.warehouseType,
    })
    .from(salesInvoiceLines)
    .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, salesInvoiceLines.productId)))
    .leftJoin(warehouses, and(eq(warehouses.organizationId, organizationId), eq(warehouses.id, salesInvoiceLines.warehouseId)))
    .where(and(eq(salesInvoiceLines.organizationId, organizationId), inArray(salesInvoiceLines.invoiceId, creditIds)))
    .orderBy(asc(salesInvoiceLines.lineNo));

  const destByInv = new Map<string, Set<'good_stock' | 'quarantine_claim'>>();

  for (const row of rows) {
    const dest: 'good_stock' | 'quarantine_claim' =
      row.warehouseType === 'quarantine_claim' ? 'quarantine_claim' : 'good_stock';
    const destSet = destByInv.get(row.invoiceId) ?? new Set();

    destSet.add(dest);
    destByInv.set(row.invoiceId, destSet);

    const existing = out.get(row.invoiceId);
    const item = { productCode: row.productCode, productName: row.productName, qty: Number(row.qtyBase) };

    if (existing) {
      existing.items.push(item);
    } else {
      out.set(row.invoiceId, { items: [item], restockType: dest });
    }
  }

  for (const [invId, summary] of out.entries()) {
    const set = destByInv.get(invId);

    if (set && set.size > 1) {
      summary.restockType = 'mixed';
    }
  }

  return out;
}
