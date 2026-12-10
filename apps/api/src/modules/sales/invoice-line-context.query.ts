import { and, desc, eq, ne, sql } from 'drizzle-orm';
import {
  inventoryCostLayers, products, salesInvoiceLines, salesInvoices, uoms, warehouses,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { perBaseUnitMinor } from './invoice-last-rate.js';

export interface InvoiceLineContext {
  productId: string;
  customerId: string | null;
  lastRate: { unitPrice: number; baseUomCode: string | null; invoiceNumber: string; invoiceDate: string } | null;
  stockByLocation: Array<{ warehouseId: string; name: string; qty: number }>;
}

export async function getInvoiceLineContext(
  db: TezAccountDb,
  organizationId: string,
  productId: string,
  customerId: string | null
): Promise<InvoiceLineContext> {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const lastRows = customerId
        ? await tx
            .select({
              unitPriceMinor: salesInvoiceLines.unitPriceMinor,
              qtyUom: salesInvoiceLines.qtyUom,
              qtyBase: salesInvoiceLines.qtyBase,
              baseUomCode: uoms.code,
              invoiceNumber: salesInvoices.invoiceNumber,
              invoiceDate: salesInvoices.invoiceDate,
            })
            .from(salesInvoiceLines)
            .innerJoin(salesInvoices, eq(salesInvoices.id, salesInvoiceLines.invoiceId))
            .innerJoin(products, eq(products.id, salesInvoiceLines.productId))
            .leftJoin(uoms, eq(uoms.id, products.baseUomId))
            .where(
              and(
                eq(salesInvoiceLines.organizationId, organizationId),
                eq(salesInvoices.organizationId, organizationId),
                eq(salesInvoiceLines.productId, productId),
                eq(salesInvoices.customerId, customerId),
                eq(salesInvoices.docType, 'SI'),
                ne(salesInvoices.status, 'voided')
              )
            )
            .orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt))
            .limit(1)
        : [];

      const stockRows = await tx
        .select({
          warehouseId: warehouses.id,
          name: warehouses.name,
          qty: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase}), 0)`,
        })
        .from(inventoryCostLayers)
        .innerJoin(warehouses, and(eq(warehouses.organizationId, organizationId), eq(warehouses.id, inventoryCostLayers.warehouseId)))
        .where(
          and(
            eq(inventoryCostLayers.organizationId, organizationId),
            eq(inventoryCostLayers.productId, productId),
            sql`${inventoryCostLayers.qtyRemainingBase} > 0`,
            ne(warehouses.warehouseType, 'quarantine_claim')
          )
        )
        .groupBy(warehouses.id, warehouses.name)
        .orderBy(warehouses.name);

      const last = lastRows[0];

      return {
        productId,
        customerId,
        lastRate: last
          ? {
              unitPrice: minorToNumber(perBaseUnitMinor(last.unitPriceMinor, last.qtyUom, last.qtyBase)),
              baseUomCode: last.baseUomCode,
              invoiceNumber: last.invoiceNumber,
              invoiceDate: last.invoiceDate,
            }
          : null,
        stockByLocation: stockRows.map((r) => ({ warehouseId: r.warehouseId, name: r.name, qty: Number(r.qty) })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
