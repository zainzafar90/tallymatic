import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { reconstructHistoricalLayersTx } from './historical-stock.helper.js';
import { reportPeriod } from './report-table.js';
import { importReport } from './import-report.js';
import { resolveSupplierRmaStatus } from '../claims/supplier-rma-status.js';
import { and, count, desc, eq, lte } from 'drizzle-orm';
import { evaluateLotDualClockRisk } from '@tezaccount/accounting-core';
import {
  claims,
  products,
  stockLots,
  suppliers,
  warehouses,
  type TezAccountTx,
} from '@tezaccount/db';
import { generatedValueField, minorToNumber, toMinor, resolveReportVariant, type GeneratedValueCode } from '@tezaccount/shared';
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

  if (req.engineId === 'landed_cost_lc') {
    return importReport(tx, req, variant);
  }

  const org = req.organizationId;

  if (variant === 'claims_register' || variant === 'open_rma') {
    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
    const claimRows = await tx.select({
      claim: claims, product: products.name, supplier: suppliers.businessName,
    }).from(claims).innerJoin(products, and(eq(products.organizationId, org), eq(products.id, claims.productId)))
      .leftJoin(suppliers, and(eq(suppliers.organizationId, org), eq(suppliers.id, claims.supplierId)))
      .where(and(eq(claims.organizationId, org), reportPeriod(claims.claimDate, req)))
      .orderBy(desc(claims.createdAt), claims.id);
    const directClaim: GeneratedValueCode = 'direct_claim';
    const filteredClaims = variant === 'open_rma'
      ? claimRows.filter(({ claim }) => resolveSupplierRmaStatus(claim) === 'open_with_supplier')
      : claimRows;
    const rows = filteredClaims.map(({ claim: c, product, supplier }) => ({
      claimNo: c.claimNumber, date: c.claimDate, product,
      supplier: c.supplierId ? (supplier ?? 'Supplier') : 'Direct',
      [generatedValueField('supplier')]: c.supplierId ? null : directClaim,
      qty: Number(c.qtyBase), resolution: c.resolution, status: c.claimStatus,
      amount: minorToNumber(c.approvedAmountMinor, baseDigits), cost: minorToNumber(c.carryingCostMinor, baseDigits),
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

  const lots = await tx.select({
    lot: stockLots, name: products.name, warehouse: warehouses.name, warehouseType: warehouses.warehouseType,
  }).from(stockLots)
    .innerJoin(products, and(eq(products.organizationId, org), eq(products.id, stockLots.productId)))
    .innerJoin(warehouses, and(eq(warehouses.organizationId, org), eq(warehouses.id, stockLots.warehouseId)))
    .where(and(eq(stockLots.organizationId, org), req.toDate ? lte(stockLots.receivedDate, asOfDate) : undefined))
    .orderBy(desc(stockLots.receivedDate), stockLots.id);
  const counts = await tx.select({ lot: claims.lotId, claims: count() }).from(claims)
    .where(and(eq(claims.organizationId, org), req.toDate ? lte(claims.claimDate, asOfDate) : undefined)).groupBy(claims.lotId);
  const claimsByLot = new Map(counts.map(r => [r.lot, r.claims]));
  const quantities = new Map<string, bigint>();

  if (req.toDate) {
    for (const layer of await reconstructHistoricalLayersTx(tx, org, asOfDate)) {
      if (layer.lotId) {
        quantities.set(layer.lotId, (quantities.get(layer.lotId) ?? 0n) + toMinor(layer.qtyAsOf.toFixed(4), 4));
      }
    }
  }

  const lotRows = lots.map(({ lot, name, warehouse, warehouseType }) => ({
    id: lot.id, name, warehouse, warehouseType, lotCode: lot.lotCode,
    supplierWarrantyUntil: lot.supplierWarrantyUntil, shelfExpiryDate: lot.shelfExpiryDate,
    qty: req.toDate ? minorToNumber(quantities.get(lot.id) ?? 0n, 4) : Number(lot.qtyRemainingBase),
  }));
  const isQuarantine = variant === 'quarantine_stock';
  const isFefoOnly = variant === 'fefo_expiry';
  const rows = lotRows
    .filter((l) => {
      if (l.qty <= 0) {
        return false;
      }

      const whType = l.warehouseType;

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
      const risk = evaluateLotDualClockRisk(asOfDate, {
        qtyRemaining: l.qty,
        warehouseType: l.warehouseType,
        shelfExpiryDate: l.shelfExpiryDate,
        supplierWarrantyUntil: l.supplierWarrantyUntil,
      });

      return {
        lotCode: l.lotCode,
        product: l.name,
        warehouse: l.warehouse,
        qty: l.qty,
        supplierWarrantyUntil: l.supplierWarrantyUntil ?? '-',
        shelfExpiry: l.shelfExpiryDate ?? '-',
        risk: risk.severity,
        openClaims: claimsByLot.get(l.id) ?? 0,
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
    totals: { lots: rows.length, claims: rows.reduce((sum, row) => sum + row.openClaims, 0) },
  };
}
