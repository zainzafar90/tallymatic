import { selectedValues } from './report-selection.js';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { salesInvoices, supplierBills, type TezAccountTx } from '@tezaccount/db';
import type { HistoricalOpenDoc } from './historical-aging.helper.js';
import type { HistoricalLayer, StockScope } from './historical-stock.helper.js';

export async function tryFastCurrentOpenDocsTx(
  tx: TezAccountTx,
  orgId: string,
  partyType: 'customer' | 'supplier',
  asOfDate: string
): Promise<HistoricalOpenDoc[] | null> {
  const futureRes = await tx.execute(sql`
    SELECT (
      EXISTS(SELECT 1 FROM journal_entries WHERE organization_id = ${orgId} AND entry_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM sales_invoices WHERE organization_id = ${orgId} AND invoice_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM supplier_bills WHERE organization_id = ${orgId} AND bill_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM receipt_unit_allocations WHERE organization_id = ${orgId} AND POSITION('@' IN allocation_mode) > 0 AND SPLIT_PART(allocation_mode, '@', 2) > ${asOfDate})
      OR EXISTS(SELECT 1 FROM claims WHERE organization_id = ${orgId} AND claim_date > ${asOfDate})
    ) AS has_future
  `);

  if ((futureRes.rows[0] as { has_future?: boolean } | undefined)?.has_future) {
    return null;
  }

  if (partyType === 'customer') {
    return tx
      .select({ partyId: salesInvoices.customerId, date: salesInvoices.invoiceDate, number: salesInvoices.invoiceNumber, dueDate: salesInvoices.dueDate, balanceMinor: salesInvoices.balanceDueMinor })
      .from(salesInvoices)
      .where(and(eq(salesInvoices.organizationId, orgId), eq(salesInvoices.docType, 'SI'), inArray(salesInvoices.status, ['approved', 'partially_paid']), gt(salesInvoices.balanceDueMinor, 0n)));
  }

  return tx
    .select({ partyId: supplierBills.supplierId, date: supplierBills.billDate, number: supplierBills.billNumber, dueDate: supplierBills.dueDate, balanceMinor: supplierBills.balanceDueMinor })
    .from(supplierBills)
    .where(and(eq(supplierBills.organizationId, orgId), eq(supplierBills.docType, 'VI'), inArray(supplierBills.status, ['approved', 'partially_paid']), gt(supplierBills.balanceDueMinor, 0n)));
}

export async function tryFastCurrentStockLayersTx(
  tx: TezAccountTx,
  orgId: string,
  asOfDate: string,
  scope: StockScope = {}
): Promise<HistoricalLayer[] | null> {
  const futureRes = await tx.execute(sql`
    SELECT (
      EXISTS(SELECT 1 FROM journal_entries WHERE organization_id = ${orgId} AND entry_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM inventory_cost_layers WHERE organization_id = ${orgId} AND layer_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM fulfillment_notes WHERE organization_id = ${orgId} AND (doc_date > ${asOfDate} OR dispatch_voided_on > ${asOfDate}))
      OR EXISTS(SELECT 1 FROM stock_transfers WHERE organization_id = ${orgId} AND transfer_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM claims WHERE organization_id = ${orgId} AND claim_date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM landed_costs WHERE organization_id = ${orgId} AND date > ${asOfDate})
      OR EXISTS(SELECT 1 FROM cost_layer_consumptions WHERE organization_id = ${orgId} AND (created_at::date > ${asOfDate}::date OR effective_date > ${asOfDate}))
    ) AS has_future
  `);

  if ((futureRes.rows[0] as { has_future?: boolean } | undefined)?.has_future) {
    return null;
  }

  const productIds = selectedValues(scope.productId, scope.productIds);
  const res = await tx.execute(sql`
    SELECT l.id, l.product_id, l.warehouse_id, l.lot_id, l.source_type, l.layer_date,
           l.qty_remaining_base::text AS qty_rem,
           l.unit_cost_minor::text AS unit_cost,
           l.landed_cost_per_unit_minor::text AS landed_cost,
           l.remaining_cost_minor::text AS rem_cost
    FROM inventory_cost_layers l
    LEFT JOIN supplier_bills b ON l.source_type = 'VI' AND l.source_id = b.id AND b.organization_id = ${orgId}
    WHERE l.organization_id = ${orgId}
      AND l.qty_remaining_base > 0
      ${productIds ? sql`AND l.product_id IN ${productIds}` : sql.empty()}
      ${scope.warehouseId ? sql`AND l.warehouse_id = ${scope.warehouseId}` : sql.empty()}
      ${scope.serialNumber ? sql`AND l.lot_id IN (
        SELECT id FROM stock_lots WHERE organization_id = ${orgId} AND lower(btrim(serial_number)) = lower(btrim(${scope.serialNumber}))
      )` : sql.empty()}
      AND (b.id IS NULL OR b.status <> 'voided')
  `);

  return (res.rows as Array<{
    id: string; product_id: string; warehouse_id: string; lot_id: string | null;
    source_type: string; layer_date: string; qty_rem: string; unit_cost: string;
    landed_cost: string; rem_cost: string | null;
  }>).map((l) => {
    const qtyAsOf = Number(Number(l.qty_rem).toFixed(4));
    const unitTotalMinor = BigInt(l.unit_cost) + BigInt(l.landed_cost);
    const valuationMinor =
      l.rem_cost !== null
        ? BigInt(l.rem_cost)
        : (BigInt(Math.round(qtyAsOf * 10_000)) * unitTotalMinor + 5000n) / 10_000n;

    return {
      id: l.id, productId: l.product_id, warehouseId: l.warehouse_id, lotId: l.lot_id,
      sourceType: l.source_type, layerDate: l.layer_date, qtyAsOf, unitTotalMinor,
      valuationMinor: valuationMinor > 0n ? valuationMinor : 0n,
    };
  });
}
