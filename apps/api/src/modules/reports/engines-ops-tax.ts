import { resolveSupplierRmaStatus } from '../claims/supplier-rma-status.js';
import { desc } from 'drizzle-orm';
import { evaluateLotDualClockRisk } from '@tezaccount/accounting-core';
import {
  claims,
  landedCosts,
  lettersOfCredit,
  products,
  stockLots,
  suppliers,
  warehouses,
  type TezAccountTx,
} from '@tezaccount/db';
import { generatedValueField, minorToNumber, resolveReportVariant, type GeneratedValueCode } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { runInventoryVariantTx } from './inventory-report.helper.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runOpsAndTaxEngine(
  tx: TezAccountTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  const asOfDate = req.toDate ?? todayIsoDate();
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (req.engineId === 'inventory_valuation' || req.engineId === 'serial_trace') {
    return runInventoryVariantTx(tx, req, variant, asOfDate);
  }

  const [prodRows, whRows, lotRows, claimRows, lndRows, lcRows, suppRows] = await Promise.all([
    tx.select().from(products),
    tx.select().from(warehouses),
    tx.select().from(stockLots).orderBy(desc(stockLots.receivedDate)),
    tx.select().from(claims).orderBy(desc(claims.createdAt)),
    tx.select().from(landedCosts).orderBy(desc(landedCosts.date)),
    tx.select().from(lettersOfCredit).orderBy(desc(lettersOfCredit.openDate)),
    tx.select().from(suppliers),
  ]);
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const whById = new Map(whRows.map((w) => [w.id, w]));
  const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));
  const directClaim: GeneratedValueCode = 'direct_claim';

  if (req.engineId === 'warranty_claims_rma') {
    if (variant === 'claims_register' || variant === 'open_rma') {
      const filteredClaims = variant === 'open_rma'
        ? claimRows.filter((c) => resolveSupplierRmaStatus(c) === 'open_with_supplier')
        : claimRows;
      const rows = filteredClaims.map((c) => ({
        claimNo: c.claimNumber, date: c.claimDate, product: prodById.get(c.productId)?.name ?? 'Item',
        supplier: c.supplierId ? (suppById.get(c.supplierId) ?? 'Supplier') : 'Direct',
        [generatedValueField('supplier')]: c.supplierId ? null : directClaim,
        qty: Number(c.qtyBase), resolution: c.resolution, status: c.claimStatus,
        amount: minorToNumber(c.approvedAmountMinor), cost: minorToNumber(c.carryingCostMinor),
      }));

      return {
        engineId: req.engineId,
        title: variant === 'open_rma' ? 'Open Supplier RMA Recovery' : 'Customer Warranty Claims Register',
        presetName: req.presetName ?? 'Customer Warranty Claims Register',
        basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
        columns: [
          { key: 'claimNo', label: 'Claim #', type: 'string' }, { key: 'date', label: 'Date', type: 'string' },
          { key: 'product', label: 'Product', type: 'string' }, { key: 'supplier', label: 'Supplier', type: 'string' },
          { key: 'qty', label: 'Qty', type: 'number' }, { key: 'resolution', label: 'Resolution', type: 'string' },
          { key: 'status', label: 'Status', type: 'string' }, { key: 'amount', label: 'Approved', type: 'number' },
          { key: 'cost', label: 'Carrying Cost', type: 'number' },
        ],
        rows,
        totals: { claims: rows.length },
      };
    }

    const isQuarantine = variant === 'quarantine_stock';
    const isFefoOnly = variant === 'fefo_expiry';
    const rows = lotRows
      .filter((l) => {
        if (Number(l.qtyRemainingBase) <= 0) {
          return false;
        }

        const whType = whById.get(l.warehouseId)?.warehouseType ?? 'standard';

        if (isQuarantine) {
          return whType === 'quarantine_claim';
        }

        if (whType === 'quarantine_claim') {
          return false;
        }

        return isFefoOnly ? l.shelfExpiryDate !== null : true;
      })
      .sort((a, b) => {
        const keyA = isFefoOnly ? (a.shelfExpiryDate ?? '9999-12-31') : (a.supplierWarrantyUntil ?? '9999-12-31');
        const keyB = isFefoOnly ? (b.shelfExpiryDate ?? '9999-12-31') : (b.supplierWarrantyUntil ?? '9999-12-31');

        return keyA.localeCompare(keyB);
      })
      .map((l) => {
        const wh = whById.get(l.warehouseId);
        const risk = evaluateLotDualClockRisk(asOfDate, {
          qtyRemaining: Number(l.qtyRemainingBase),
          warehouseType: wh?.warehouseType,
          shelfExpiryDate: l.shelfExpiryDate,
          supplierWarrantyUntil: l.supplierWarrantyUntil,
        });

        return {
          lotCode: l.lotCode,
          product: prodById.get(l.productId)?.name ?? 'Item',
          warehouse: wh?.name ?? 'Main',
          qty: Number(l.qtyRemainingBase),
          supplierWarrantyUntil: l.supplierWarrantyUntil ?? '-',
          shelfExpiry: l.shelfExpiryDate ?? '-',
          risk: risk.severity,
          openClaims: claimRows.filter((c) => c.lotId === l.id).length,
        };
      });
    let lotTitle = 'Dual-Clock Shelf-Warranty & RMA Report';

    if (isQuarantine) {
      lotTitle = 'Quarantine Claim Stock Valuation';
    } else if (isFefoOnly) {
      lotTitle = 'Physical Shelf-Life FEFO Alerts';
    }

    return {
      engineId: req.engineId,
      title: lotTitle,
      presetName: req.presetName ?? 'Expiring Supplier Shelf-Warranty Stock',
      basis: req.basis, generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'lotCode', label: 'Lot / Stamp', type: 'string' }, { key: 'product', label: 'Product', type: 'string' },
        { key: 'warehouse', label: 'Warehouse', type: 'string' }, { key: 'qty', label: 'Qty On Hand', type: 'number' },
        { key: 'supplierWarrantyUntil', label: 'Supplier Warranty', type: 'string' }, { key: 'shelfExpiry', label: 'Shelf Expiry', type: 'string' },
        { key: 'risk', label: 'Risk Tier', type: 'string' }, { key: 'openClaims', label: 'Claims', type: 'number' },
      ],
      rows,
      totals: { lots: rows.length, claims: claimRows.length },
    };
  }

  const lcMapped = lcRows.map((lc) => ({
    kind: 'LC', ref: lc.lcNumber, shipmentRef: lc.shipmentRef ?? '-', date: lc.openDate,
    party: suppById.get(lc.supplierId) ?? 'Supplier', currency: lc.currencyCode,
    foreignAmount: minorToNumber(lc.amountMinor), amount: minorToNumber(lc.baseAmountMinor), status: lc.status,
  }));
  const lndMapped = lndRows.map((lnd) => ({
    kind: 'LND', ref: lnd.voucherNo, shipmentRef: lnd.shipmentRef ?? '-', date: lnd.date,
    party: lnd.allocationMethod, currency: 'PKR',
    foreignAmount: minorToNumber(lnd.totalChargesMinor), amount: minorToNumber(lnd.totalChargesMinor), status: 'allocated',
  }));
  const rows = variant === 'landed_cost' ? lndMapped : lcMapped;

  return {
    engineId: req.engineId,
    title: variant === 'landed_cost' ? 'Landed Cost Detail' : 'Letter of Credit Statement',
    presetName: req.presetName ?? (variant === 'landed_cost' ? 'Landed Cost Detail' : 'Letter of Credit Statement'), basis: req.basis,
    generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'missing_prerequisite' : 'ok',
    nextStepHint: rows.length === 0 ? 'Open an LC or allocate Landed Costs in BOM, Landed & LC.' : undefined,
    hintCode: rows.length === 0 ? 'landed_cost_setup' : undefined,
    columns: [
      { key: 'kind', label: 'Type', type: 'string' }, { key: 'ref', label: 'Reference', type: 'string' },
      { key: 'shipmentRef', label: 'Shipment', type: 'string' }, { key: 'date', label: 'Date', type: 'string' },
      { key: 'party', label: 'Party / Method', type: 'string' }, { key: 'currency', label: 'Currency', type: 'string' },
      { key: 'foreignAmount', label: 'Foreign Amount', type: 'number' }, { key: 'amount', label: 'Base Amount', type: 'number' },
      { key: 'status', label: 'Status', type: 'string' },
    ],
    rows,
    totals: { entries: rows.length },
  };
}
