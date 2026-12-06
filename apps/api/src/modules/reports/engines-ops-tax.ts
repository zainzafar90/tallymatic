import { desc } from 'drizzle-orm';
import { classifyShelfDeadline } from '@tallymatic/accounting-core';
import {
  claims,
  inventoryCostLayers,
  landedCosts,
  lettersOfCredit,
  products,
  stockLots,
  suppliers,
  warehouses,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runOpsAndTaxEngine(
  tx: TallymaticTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const today = req.toDate ?? todayIsoDate();
  const [prodRows, whRows, lotRows, layerRows, claimRows, lndRows, lcRows, suppRows] = await Promise.all([
    tx.select().from(products),
    tx.select().from(warehouses),
    tx.select().from(stockLots).orderBy(desc(stockLots.receivedDate)),
    tx.select().from(inventoryCostLayers),
    tx.select().from(claims).orderBy(desc(claims.createdAt)),
    tx.select().from(landedCosts).orderBy(desc(landedCosts.date)),
    tx.select().from(lettersOfCredit).orderBy(desc(lettersOfCredit.openDate)),
    tx.select().from(suppliers),
  ]);
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const whById = new Map(whRows.map((w) => [w.id, w.name]));
  const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));

  if (req.engineId === 'warranty_claims_rma') {
    const rows = lotRows
      .filter((l) => Number(l.qtyRemainingBase) > 0)
      .map((l) => {
        const supRisk = classifyShelfDeadline(today, l.supplierWarrantyUntil ?? null);
        const expRisk = classifyShelfDeadline(today, l.shelfExpiryDate ?? null);
        const riskLevel = supRisk.severity !== 'healthy' ? supRisk.severity : expRisk.severity;

        return {
          lotCode: l.lotCode,
          product: prodById.get(l.productId)?.name ?? 'Item',
          warehouse: whById.get(l.warehouseId) ?? 'Main',
          qty: Number(l.qtyRemainingBase),
          supplierWarrantyUntil: l.supplierWarrantyUntil ?? '-',
          shelfExpiry: l.shelfExpiryDate ?? '-',
          risk: riskLevel,
          openClaims: claimRows.filter((c) => c.lotId === l.id).length,
        };
      });

    return {
      engineId: req.engineId,
      title: 'Dual-Clock Shelf-Warranty & RMA Report',
      presetName: req.presetName ?? 'Expiring Supplier Shelf-Warranty Stock',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'lotCode', label: 'Lot / Stamp', type: 'string' },
        { key: 'product', label: 'Product', type: 'string' },
        { key: 'warehouse', label: 'Warehouse', type: 'string' },
        { key: 'qty', label: 'Qty On Hand', type: 'number' },
        { key: 'supplierWarrantyUntil', label: 'Supplier Warranty', type: 'string' },
        { key: 'shelfExpiry', label: 'Shelf Expiry', type: 'string' },
        { key: 'risk', label: 'Risk Tier', type: 'string' },
        { key: 'openClaims', label: 'Claims', type: 'number' },
      ],
      rows,
      totals: { lots: rows.length, claims: claimRows.length },
    };
  }

  if (req.engineId === 'inventory_valuation' || req.engineId === 'serial_trace') {
    const rows = layerRows
      .filter((l) => Number(l.qtyRemainingBase) > 0)
      .map((l) => {
        const prod = prodById.get(l.productId);
        const unitTotal = l.unitCostMinor + l.landedCostPerUnitMinor;
        const val = BigInt(Math.round(Number(l.qtyRemainingBase) * Number(unitTotal)));

        return {
          code: prod?.code ?? '-',
          product: prod?.name ?? 'Item',
          warehouse: whById.get(l.warehouseId) ?? 'Main',
          source: l.sourceType,
          date: l.layerDate,
          qty: Number(l.qtyRemainingBase),
          unitCost: minorToNumber(unitTotal),
          valuation: minorToNumber(val),
        };
      });

    return {
      engineId: req.engineId,
      title: req.engineId === 'serial_trace' ? 'Serial & Lot Traceability' : 'FIFO & Landed Stock Valuation',
      presetName: req.presetName ?? 'Stock Valuation (By Location)',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'code', label: 'SKU', type: 'string' },
        { key: 'product', label: 'Product', type: 'string' },
        { key: 'warehouse', label: 'Location', type: 'string' },
        { key: 'source', label: 'Source', type: 'string' },
        { key: 'date', label: 'Layer Date', type: 'string' },
        { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'unitCost', label: 'Unit Cost', type: 'number' },
        { key: 'valuation', label: 'Valuation', type: 'number' },
      ],
      rows,
      totals: { layers: rows.length, totalValue: Number(rows.reduce((a, r) => a + r.valuation, 0).toFixed(2)) },
    };
  }

  const rows = [
    ...lcRows.map((lc) => ({
      kind: 'LC',
      ref: lc.lcNumber,
      date: lc.openDate,
      party: suppById.get(lc.supplierId) ?? 'Supplier',
      currency: lc.currencyCode,
      amount: minorToNumber(lc.baseAmountMinor),
      status: lc.status,
    })),
    ...lndRows.map((lnd) => ({
      kind: 'LND',
      ref: lnd.voucherNo,
      date: lnd.date,
      party: lnd.allocationMethod,
      currency: 'PKR',
      amount: minorToNumber(lnd.totalChargesMinor),
      status: 'allocated',
    })),
  ];

  return {
    engineId: req.engineId,
    title: 'Landed Costs & Letters of Credit Statement',
    presetName: req.presetName ?? 'Letter of Credit Statement',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'missing_prerequisite' : 'ok',
    nextStepHint: rows.length === 0 ? 'Open an LC or allocate Landed Costs in BOM, Landed & LC.' : undefined,
    columns: [
      { key: 'kind', label: 'Type', type: 'string' },
      { key: 'ref', label: 'Reference', type: 'string' },
      { key: 'date', label: 'Date', type: 'string' },
      { key: 'party', label: 'Party / Method', type: 'string' },
      { key: 'currency', label: 'Currency', type: 'string' },
      { key: 'amount', label: 'Base Amount', type: 'number' },
      { key: 'status', label: 'Status', type: 'string' },
    ],
    rows,
    totals: { entries: rows.length },
  };
}
