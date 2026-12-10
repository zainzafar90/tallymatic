import { eq } from 'drizzle-orm';
import {
  priceListItems,
  priceLists,
  products,
  stockLots,
  warehouses,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { reconstructHistoricalLayersTx } from './historical-stock.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runInventoryVariantTx(
  tx: TezAccountTx,
  req: ReportRunRequest,
  variant: string,
  asOfDate: string
): Promise<ReportExecutionResult> {
  const [prodRows, whRows, histLayers] = await Promise.all([
    tx.select().from(products).where(eq(products.organizationId, req.organizationId)),
    tx.select().from(warehouses).where(eq(warehouses.organizationId, req.organizationId)),
    reconstructHistoricalLayersTx(tx, req.organizationId, asOfDate),
  ]);
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const whById = new Map(whRows.map((w) => [w.id, w]));
  const sellableLayers = histLayers.filter((l) => whById.get(l.warehouseId)?.warehouseType !== 'quarantine_claim');

  if (variant === 'price_list') {
    const [lists, items] = await Promise.all([
      tx.select().from(priceLists).where(eq(priceLists.organizationId, req.organizationId)),
      tx.select().from(priceListItems).where(eq(priceListItems.organizationId, req.organizationId)),
    ]);
    const listById = new Map(lists.map((pl) => [pl.id, pl]));
    const rows = items.map((item) => {
      const pl = listById.get(item.priceListId);
      const prod = prodById.get(item.productId);

      return {
        priceList: pl?.name ?? 'Price List', sku: prod?.code ?? '-', product: prod?.name ?? 'Product',
        basePrice: minorToNumber(prod?.salePriceMinor ?? 0n), customPrice: minorToNumber(item.customPriceMinor),
        overrideDiscounts: item.overrideDiscounts ? 'Yes' : 'No', status: pl?.status ?? 'active',
      };
    });

    return {
      engineId: req.engineId, title: 'Wholesale Price Lists', presetName: req.presetName ?? 'Price List',
      basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'priceList', label: 'Price List', type: 'string' }, { key: 'sku', label: 'SKU', type: 'string' },
        { key: 'product', label: 'Product', type: 'string' }, { key: 'basePrice', label: 'Standard Rate', type: 'number' },
        { key: 'customPrice', label: 'Wholesale Rate', type: 'number' }, { key: 'overrideDiscounts', label: 'Override Disc.', type: 'string' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { priceLists: lists.length, customRates: rows.length },
    };
  }

  if (variant === 'out_of_stock' || variant === 'low_stock') {
    const qtyByProd = new Map<string, number>();

    for (const l of sellableLayers) {
      qtyByProd.set(l.productId, (qtyByProd.get(l.productId) ?? 0) + l.qtyAsOf);
    }

    const rows = prodRows
      .filter((p) => p.productType !== 'service' && p.status === 'active')
      .map((p) => ({ prod: p, qty: qtyByProd.get(p.id) ?? 0 }))
      .filter(({ prod, qty }) => (variant === 'out_of_stock' ? qty <= 0 : qty > 0 && qty <= prod.lowStockThreshold))
      .map(({ prod, qty }) => ({
        code: prod.code, product: prod.name, qtyOnHand: qty, threshold: prod.lowStockThreshold,
        purchaseCost: minorToNumber(prod.purchaseCostMinor), salePrice: minorToNumber(prod.salePriceMinor),
      }));

    return {
      engineId: req.engineId,
      title: variant === 'out_of_stock' ? 'Out of Stock Products' : 'Low Stock Alert Report',
      presetName: req.presetName ?? (variant === 'out_of_stock' ? 'Out of Stock' : 'Low Stock'),
      basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'code', label: 'SKU', type: 'string' }, { key: 'product', label: 'Product', type: 'string' },
        { key: 'qtyOnHand', label: 'Qty On Hand', type: 'number' }, { key: 'threshold', label: 'Reorder Level', type: 'number' },
        { key: 'purchaseCost', label: 'Last Cost', type: 'number' }, { key: 'salePrice', label: 'Sale Price', type: 'number' },
      ],
      rows,
      totals: { products: rows.length },
    };
  }

  if (variant === 'stock_by_batch') {
    const lotRows = await tx.select().from(stockLots).where(eq(stockLots.organizationId, req.organizationId));
    const lotById = new Map(lotRows.map((l) => [l.id, l]));
    const rows = sellableLayers.map((l) => {
      const prod = prodById.get(l.productId);
      const lot = l.lotId ? lotById.get(l.lotId) : undefined;

      return {
        code: prod?.code ?? '-', product: prod?.name ?? 'Item', warehouse: whById.get(l.warehouseId)?.name ?? 'Main',
        lotCode: lot?.lotCode ?? '-', receivedDate: lot?.receivedDate ?? l.layerDate,
        supplierWarranty: lot?.supplierWarrantyUntil ?? '-', shelfExpiry: lot?.shelfExpiryDate ?? '-',
        qty: l.qtyAsOf, valuation: minorToNumber(l.valuationMinor),
      };
    });

    return {
      engineId: req.engineId, title: 'Product Stock By Location & Batch', presetName: req.presetName ?? 'Product Stock (By Location / Batch)',
      basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'code', label: 'SKU', type: 'string' }, { key: 'product', label: 'Product', type: 'string' },
        { key: 'warehouse', label: 'Warehouse', type: 'string' }, { key: 'lotCode', label: 'Batch / Lot', type: 'string' },
        { key: 'receivedDate', label: 'Received', type: 'string' }, { key: 'supplierWarranty', label: 'Supplier Warr.', type: 'string' },
        { key: 'shelfExpiry', label: 'Shelf Expiry', type: 'string' }, { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'valuation', label: 'Value', type: 'number' },
      ],
      rows,
      totals: { batches: rows.length, totalValue: Number(rows.reduce((a, r) => a + r.valuation, 0).toFixed(2)) },
    };
  }

  const rows = sellableLayers.map((l) => {
    const prod = prodById.get(l.productId);

    return {
      code: prod?.code ?? '-', product: prod?.name ?? 'Item', warehouse: whById.get(l.warehouseId)?.name ?? 'Main',
      source: l.sourceType, date: l.layerDate, qty: l.qtyAsOf,
      unitCost: minorToNumber(l.unitTotalMinor), valuation: minorToNumber(l.valuationMinor),
    };
  });

  return {
    engineId: req.engineId,
    title: req.engineId === 'serial_trace' ? 'Serial & Lot Traceability' : `FIFO & Landed Stock Valuation (As of ${asOfDate})`,
    titleParams: { asOf: asOfDate },
    presetName: req.presetName ?? 'Stock Valuation (By Location)',
    basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'code', label: 'SKU', type: 'string' }, { key: 'product', label: 'Product', type: 'string' },
      { key: 'warehouse', label: 'Location', type: 'string' }, { key: 'source', label: 'Source', type: 'string' },
      { key: 'date', label: 'Layer Date', type: 'string' }, { key: 'qty', label: 'Qty', type: 'number' },
      { key: 'unitCost', label: 'Unit Cost', type: 'number' }, { key: 'valuation', label: 'Valuation', type: 'number' },
    ],
    rows,
    totals: { layers: rows.length, totalValue: Number(rows.reduce((a, r) => a + r.valuation, 0).toFixed(2)) },
  };
}
