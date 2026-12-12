import {
  assemblyJobs,
  auditLogs,
  costLayerConsumptions,
  inventoryCostLayers,
  stockLots,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';

export interface PersistAssemblyParams {
  baseDigits: number;
  organizationId: string;
  branchId: string;
  actorId?: string;
  jobNumber: string;
  bomId: string;
  finishedProductId: string;
  warehouseId: string;
  businessUnitId?: string;
  projectId?: string;
  jobDate: string;
  qtyProduced: number;
  actualWastageQty: number;
  lotCode?: string;
  notes?: string;
  journalId: string;
  materialCostMinor: bigint;
  wastageLossMinor: bigint;
  laborCostMinor: bigint;
  overheadCostMinor: bigint;
  totalFinishedCostMinor: bigint;
  unitFinishedCostMinor: bigint;
  consumedSummary: Array<{ productId: string; qtyBase: number; totalCostMinor: string }>;
  allSplits: Array<{ layerId: string; qtyConsumed: number; unitTotalCostMinor: bigint; totalCostMinor: bigint }>;
}

export async function persistAssemblyOutputTx(tx: TezAccountTx, p: PersistAssemblyParams) {
  const [outLot] = await tx
    .insert(stockLots)
    .values({
      organizationId: p.organizationId,
      productId: p.finishedProductId,
      warehouseId: p.warehouseId,
      lotCode: p.lotCode ?? `${p.jobNumber}-LOT`,
      receivedDate: p.jobDate,
      sourceDocType: 'ASM',
      sourceDocId: p.journalId,
      qtyReceivedBase: p.qtyProduced.toFixed(4),
      qtyRemainingBase: p.qtyProduced.toFixed(4),
    })
    .returning();

  const [outLayer] = await tx
    .insert(inventoryCostLayers)
    .values({
      organizationId: p.organizationId,
      productId: p.finishedProductId,
      warehouseId: p.warehouseId,
      lotId: outLot?.id ?? null,
      layerDate: p.jobDate,
      sourceType: 'ASM',
      sourceId: p.journalId,
      qtyInBase: p.qtyProduced.toFixed(4),
      qtyRemainingBase: p.qtyProduced.toFixed(4),
      unitCostMinor: p.unitFinishedCostMinor,
      landedCostPerUnitMinor: 0n,
      remainingCostMinor: p.totalFinishedCostMinor,
    })
    .returning();

  const [job] = await tx
    .insert(assemblyJobs)
    .values({
      organizationId: p.organizationId,
      branchId: p.branchId,
      jobNumber: p.jobNumber,
      bomId: p.bomId,
      finishedProductId: p.finishedProductId,
      warehouseId: p.warehouseId,
      businessUnitId: p.businessUnitId ?? null,
      projectId: p.projectId ?? null,
      jobDate: p.jobDate,
      qtyProducedBase: p.qtyProduced.toFixed(4),
      actualWastageQtyBase: p.actualWastageQty.toFixed(4),
      materialCostMinor: p.materialCostMinor,
      wastageLossMinor: p.wastageLossMinor,
      laborCostMinor: p.laborCostMinor,
      overheadCostMinor: p.overheadCostMinor,
      totalCostMinor: p.totalFinishedCostMinor,
      unitCostMinor: p.unitFinishedCostMinor,
      outputLotId: outLot?.id ?? null,
      outputCostLayerId: outLayer?.id ?? null,
      journalEntryId: p.journalId,
      consumedComponentsJson: p.consumedSummary,
      status: 'completed',
      notes: p.notes ?? null,
      createdBy: p.actorId,
    })
    .returning();

  if (job && p.allSplits.length > 0) {
    await tx.insert(costLayerConsumptions).values(
      p.allSplits.map((s) => ({
        organizationId: p.organizationId,
        costLayerId: s.layerId,
        consumerType: 'ASM',
        consumerId: job.id,
        qtyConsumedBase: s.qtyConsumed.toFixed(4),
        unitTotalCostMinor: s.unitTotalCostMinor,
        totalCostMinor: s.totalCostMinor,
        journalEntryId: p.journalId,
      }))
    );
  }

  await tx.insert(auditLogs).values({
    organizationId: p.organizationId,
    actorId: p.actorId,
    eventType: 'post',
    entityType: 'assembly_job',
    entityId: job?.id,
    diffJson: { jobNumber: p.jobNumber, qtyProduced: p.qtyProduced, totalCostMinor: p.totalFinishedCostMinor.toString() },
  });

  return {
    id: job?.id ?? '',
    jobNumber: p.jobNumber,
    qtyProduced: p.qtyProduced,
    totalCost: minorToNumber(p.totalFinishedCostMinor, p.baseDigits),
    unitCost: minorToNumber(p.unitFinishedCostMinor, p.baseDigits),
    wastageLoss: minorToNumber(p.wastageLossMinor, p.baseDigits),
    outputLayerId: outLayer?.id ?? null,
  };
}
