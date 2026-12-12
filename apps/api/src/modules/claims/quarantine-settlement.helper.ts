import { and, asc, desc, eq } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import { inventoryCostLayers, stockLots, suppliers, warehouses, type TezAccountTx } from '@tezaccount/db';
import type { SettleSupplierRmaInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { toScaledQty } from './claim-validation.js';

export const QTY_SCALE = 10000n;

export function resolveRmaDebitAccount(outcome: SettleSupplierRmaInput['outcome']): string {
  if (outcome === 'supplier_replacement') {
    return NOMINAL_CODES.STOCK;
  }

  if (outcome === 'supplier_credit') {
    return NOMINAL_CODES.TRADE_CREDITORS;
  }

  return NOMINAL_CODES.WARRANTY_EXPENSE;
}

export function formatScaledQty(scaled: bigint): string {
  const whole = scaled / QTY_SCALE;
  const frac = String(scaled % QTY_SCALE).padStart(4, '0');

  return `${whole}.${frac}`;
}

export async function resolveQuarantineBranchAndWarehouseTx(
  tx: TezAccountTx,
  organizationId: string,
  quarantineWarehouseId: string | null,
  fallbackBranchId: string,
  fallbackMainWarehouseId: string
): Promise<{ branchId: string; standardWarehouseId: string }> {
  const [quarWh] = quarantineWarehouseId
    ? await tx.select({ branchId: warehouses.branchId }).from(warehouses)
        .where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.id, quarantineWarehouseId))).limit(1)
    : [];
  const branchId = quarWh?.branchId ?? fallbackBranchId;
  const [branchMainWh] = await tx.select({ id: warehouses.id }).from(warehouses)
    .where(and(
      eq(warehouses.organizationId, organizationId), eq(warehouses.branchId, branchId),
      eq(warehouses.warehouseType, 'standard'), eq(warehouses.status, 'active')
    ))
    .orderBy(desc(warehouses.isDefault), asc(warehouses.id))
    .limit(1);

  return { branchId, standardWarehouseId: branchMainWh?.id ?? fallbackMainWarehouseId };
}

export async function resolveEffectiveSupplierTx(
  tx: TezAccountTx,
  organizationId: string,
  outcome: SettleSupplierRmaInput['outcome'],
  overrideSupplierId?: string,
  existingSupplierId?: string | null
): Promise<string | null> {
  const effectiveSupplierId = overrideSupplierId ?? existingSupplierId ?? null;

  if (effectiveSupplierId && (overrideSupplierId || outcome === 'supplier_credit')) {
    const [sup] = await tx.select({ id: suppliers.id }).from(suppliers)
      .where(and(eq(suppliers.organizationId, organizationId), eq(suppliers.id, effectiveSupplierId))).limit(1).for('no key update');

    if (!sup) {
      throw new NotFoundError(`Supplier not found: ${effectiveSupplierId}`);
    }
  }

  if (outcome === 'supplier_credit' && !effectiveSupplierId) {
    throw new DomainError('Select a supplier before settling quarantine stock as a supplier credit', 400, 'SUPPLIER_REQUIRED_FOR_CREDIT');
  }

  return effectiveSupplierId;
}

export interface QuarantineRelief {
  qLot: typeof stockLots.$inferSelect;
  relievedQtyScaled: bigint;
  relievedCostMinor: bigint;
  splits: { layerId: string; qtyScaled: bigint; costMinor: bigint }[];
}

export async function relieveQuarantineLotTx(
  tx: TezAccountTx,
  params: { organizationId: string; lotId: string; settledDate: string; qtyScaled?: bigint; fallbackUnitCostMinor: bigint }
): Promise<QuarantineRelief> {
  const [qLot] = await tx.select().from(stockLots)
    .where(and(eq(stockLots.organizationId, params.organizationId), eq(stockLots.id, params.lotId)))
    .for('update');

  if (!qLot) {
    throw new DomainError('Quarantine lot not found or depleted', 409, 'QUARANTINE_DEPLETED');
  }

  if (params.settledDate < qLot.receivedDate) {
    throw new DomainError('Supplier RMA cannot precede entry into Quarantine Stock', 400, 'RMA_BEFORE_QUARANTINE');
  }

  const availScaled = toScaledQty(qLot.qtyRemainingBase);
  const relieveScaled = params.qtyScaled ?? availScaled;

  if (relieveScaled <= 0n || availScaled < relieveScaled) {
    throw new DomainError('Quarantine lot has insufficient quantity to settle RMA', 409, 'QUARANTINE_DEPLETED');
  }

  const layers = await tx.select().from(inventoryCostLayers)
    .where(and(eq(inventoryCostLayers.organizationId, params.organizationId), eq(inventoryCostLayers.lotId, qLot.id)))
    .orderBy(asc(inventoryCostLayers.layerDate), asc(inventoryCostLayers.createdAt), asc(inventoryCostLayers.id))
    .for('update');

  const splits: QuarantineRelief['splits'] = [];
  let need = relieveScaled;
  let relievedCostMinor = 0n;

  for (const layer of layers) {
    if (need <= 0n) {
      break;
    }

    const layerAvail = toScaledQty(layer.qtyRemainingBase);

    if (layerAvail <= 0n) {
      continue;
    }

    const take = need < layerAvail ? need : layerAvail;
    const layerRemCost =
      layer.remainingCostMinor ??
      ((layer.unitCostMinor + layer.landedCostPerUnitMinor) * layerAvail + QTY_SCALE / 2n) / QTY_SCALE;
    const takeCost = take === layerAvail ? layerRemCost : (layerRemCost * take + layerAvail / 2n) / layerAvail;

    await tx.update(inventoryCostLayers)
      .set({ qtyRemainingBase: formatScaledQty(layerAvail - take), remainingCostMinor: layerRemCost - takeCost })
      .where(and(eq(inventoryCostLayers.organizationId, params.organizationId), eq(inventoryCostLayers.id, layer.id)));

    splits.push({ layerId: layer.id, qtyScaled: take, costMinor: takeCost });
    relievedCostMinor += takeCost;
    need -= take;
  }

  if (need > 0n) {
    relievedCostMinor += (params.fallbackUnitCostMinor * need + QTY_SCALE / 2n) / QTY_SCALE;
  }

  await tx.update(stockLots)
    .set({ qtyRemainingBase: formatScaledQty(availScaled - relieveScaled) })
    .where(and(eq(stockLots.organizationId, params.organizationId), eq(stockLots.id, qLot.id)));

  return { qLot, relievedQtyScaled: relieveScaled, relievedCostMinor, splits };
}

export async function createReplacementStockLotTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    productId: string;
    standardWarehouseId: string;
    originalSerial: string | null;
    replacementSerial?: string;
    supplierId: string | null;
    lotCode: string;
    settledDate: string;
    freshWarrantyDays: number;
    sourceDocId: string;
    qtyBase: string;
    qtyScaled: bigint;
    totalCostMinor: bigint;
  }
): Promise<void> {
  if (params.originalSerial && !params.replacementSerial) {
    throw new DomainError('Enter the serial of the replacement unit', 400, 'REPLACEMENT_SERIAL_REQUIRED');
  }

  const unitCostMinor = params.qtyScaled > 0n ? (params.totalCostMinor * QTY_SCALE) / params.qtyScaled : 0n;
  const [newLot] = await tx.insert(stockLots).values({
    organizationId: params.organizationId, productId: params.productId, warehouseId: params.standardWarehouseId,
    supplierId: params.supplierId, serialNumber: params.replacementSerial, lotCode: params.lotCode, receivedDate: params.settledDate,
    supplierWarrantyUntil: addDaysIso(params.settledDate, params.freshWarrantyDays),
    sourceDocType: 'CLM', sourceDocId: params.sourceDocId, qtyReceivedBase: params.qtyBase, qtyRemainingBase: params.qtyBase,
  }).returning();

  if (newLot) {
    await tx.insert(inventoryCostLayers).values({
      organizationId: params.organizationId, productId: params.productId, warehouseId: params.standardWarehouseId,
      lotId: newLot.id, layerDate: params.settledDate, sourceType: 'CLM', sourceId: params.sourceDocId,
      qtyInBase: params.qtyBase, qtyRemainingBase: params.qtyBase, unitCostMinor, remainingCostMinor: params.totalCostMinor,
    });
  }
}
