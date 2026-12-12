import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { and, eq, inArray } from 'drizzle-orm';
import {
  computeAssemblyCostBreakdown,
  explodeBomLeafComponents,
  type BomGraphNode,
  type JournalLineInput,
} from '@tezaccount/accounting-core';
import { boms, products, warehouses, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { mulQtyMinor, toMinor, type RunAssemblyJobInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { assemblyCostAccessTx, type AssemblyActor } from './assembly-access.js';
import { persistAssemblyOutputTx } from './assembly-persistence.js';

export async function runAssemblyJob(
  db: TezAccountDb,
  input: RunAssemblyJobInput & { organizationId: string; actor: AssemblyActor; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actor, idempotencyKey, ...payload } = input;
    const { actorId } = actor;
    const hideCost = await assemblyCostAccessTx(tx, organizationId, actor, payload);
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/manufacturing/assembly-jobs',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const [defaults, allBoms] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select().from(boms).where(and(eq(boms.organizationId, organizationId), eq(boms.status, 'active'))),
        ]);
        const targetBom = allBoms.find((b) => b.id === payload.bomId);

        if (!targetBom) {
          throw new NotFoundError('Active BOM not found');
        }

        const warehouseId = payload.warehouseId ?? defaults.mainWarehouseId;
        const [wh] = await tx
          .select()
          .from(warehouses)
          .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)))
          .limit(1);

        if (!wh || wh.status !== 'active' || wh.warehouseType === 'quarantine_claim') {
          throw new DomainError('Assembly requires an active non-quarantine warehouse', 400, 'INVALID_WAREHOUSE');
        }

        const bomMap = new Map<string, BomGraphNode>(
          allBoms.map((b) => [
            b.id,
            { id: b.id, finishedProductId: b.finishedProductId, yieldQtyBase: Number(b.yieldQtyBase), components: b.componentsJson },
          ])
        );
        const totalInputTarget = payload.qtyProduced + (payload.actualWastageQty ?? 0);
        const leafRequirements = explodeBomLeafComponents(targetBom.id, bomMap, totalInputTarget).sort((a, b) =>
          a.productId.localeCompare(b.productId)
        );
        const allProductIds = [...new Set([targetBom.finishedProductId, ...leafRequirements.map((r) => r.productId)])];
        const prodRows = await tx
          .select()
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, allProductIds)));
        const prodById = new Map(prodRows.map((p) => [p.id, p]));
        const fgProduct = prodById.get(targetBom.finishedProductId);

        if (!fgProduct) {
          throw new NotFoundError('Finished product not found');
        }

        const fgUnitId = payload.businessUnitId ?? fgProduct.defaultBusinessUnitId ?? undefined;
        const jobNumber = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'ASM', payload.jobDate);
        const consumedSummary: Array<{ productId: string; qtyBase: number; totalCostMinor: string }> = [];
        const allSplits: Array<{ layerId: string; qtyConsumed: number; unitTotalCostMinor: bigint; totalCostMinor: bigint }> = [];
        const journalLines: JournalLineInput[] = [];
        let materialCostMinor = 0n;

        for (const req of leafRequirements) {
          const compProd = prodById.get(req.productId);

          if (!compProd) {
            throw new NotFoundError(`Component product not found: ${req.productId}`);
          }

          const method = compProd.trackShelfExpiry || compProd.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
          const { consumed } = await consumeInventoryTx(tx, {
            productId: compProd.id, warehouseId: wh.id, qty: req.qtyBase, method, issueDate: payload.jobDate,
          });

          materialCostMinor += consumed.totalCostMinor;
          consumedSummary.push({ productId: compProd.id, qtyBase: req.qtyBase, totalCostMinor: consumed.totalCostMinor.toString() });

          for (const s of consumed.splits) {
            allSplits.push({ layerId: s.layerId, qtyConsumed: s.qtyConsumed, unitTotalCostMinor: s.unitTotalCostMinor, totalCostMinor: s.totalCostMinor });
          }

          if (consumed.totalCostMinor > 0n) {
            journalLines.push({
              accountCode: NOMINAL_CODES.STOCK,
              description: `${jobNumber} consume ${compProd.name}`,
              debitBaseMinor: 0n,
              creditBaseMinor: consumed.totalCostMinor,
              businessUnitId: payload.businessUnitId ?? compProd.defaultBusinessUnitId ?? fgUnitId,
              projectId: payload.projectId,
              productId: compProd.id,
            });
          }
        }

        const batchScale = payload.qtyProduced / Math.max(0.0001, Number(targetBom.yieldQtyBase));
        const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, organizationId);
        const laborCostMinor =
          payload.laborCostMajorOverride !== undefined
            ? toMinor(payload.laborCostMajorOverride, baseDigits)
            : mulQtyMinor(batchScale, targetBom.laborCostMinor);
        const overheadCostMinor =
          payload.overheadCostMajorOverride !== undefined
            ? toMinor(payload.overheadCostMajorOverride, baseDigits)
            : mulQtyMinor(batchScale, targetBom.overheadCostMinor);
        const cost = computeAssemblyCostBreakdown({
          qtyProducedBase: payload.qtyProduced,
          actualWastageQtyBase: payload.actualWastageQty ?? 0,
          expectedWastageBps: targetBom.expectedWastageBps,
          materialCostMinor,
          laborCostMinor,
          overheadCostMinor,
        });

        journalLines.unshift({
          accountCode: NOMINAL_CODES.STOCK,
          description: `${jobNumber} produce ${fgProduct.name}`,
          debitBaseMinor: cost.totalFinishedCostMinor,
          creditBaseMinor: 0n,
          businessUnitId: fgUnitId,
          projectId: payload.projectId,
          productId: fgProduct.id,
        });

        if (cost.abnormalWastageLossMinor > 0n) {
          journalLines.push({
            accountCode: NOMINAL_CODES.MFG_WASTAGE_LOSS,
            description: `${jobNumber} abnormal wastage`,
            debitBaseMinor: cost.abnormalWastageLossMinor,
            creditBaseMinor: 0n,
            businessUnitId: fgUnitId,
            projectId: payload.projectId,
            productId: fgProduct.id,
          });
        }

        if (laborCostMinor + overheadCostMinor > 0n) {
          journalLines.push({
            accountCode: NOMINAL_CODES.MFG_OVERHEAD_APPLIED,
            description: `${jobNumber} applied labor and overhead`,
            debitBaseMinor: 0n,
            creditBaseMinor: laborCostMinor + overheadCostMinor,
            businessUnitId: fgUnitId,
            projectId: payload.projectId,
          });
        }

        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'ASM',
          voucherNo: jobNumber,
          entryDate: payload.jobDate,
          reference: targetBom.code,
          memo: payload.notes ?? `Assembly ${jobNumber} (${fgProduct.name})`,
          lines: journalLines,
        });

        return persistAssemblyOutputTx(tx, {
          baseDigits,
          organizationId,
          branchId: defaults.branchId,
          actorId,
          jobNumber,
          bomId: targetBom.id,
          finishedProductId: fgProduct.id,
          warehouseId: wh.id,
          businessUnitId: fgUnitId,
          projectId: payload.projectId,
          jobDate: payload.jobDate,
          qtyProduced: payload.qtyProduced,
          actualWastageQty: payload.actualWastageQty ?? 0,
          lotCode: payload.lotCode,
          notes: payload.notes,
          journalId: journal.id,
          materialCostMinor,
          wastageLossMinor: cost.abnormalWastageLossMinor,
          laborCostMinor,
          overheadCostMinor,
          totalFinishedCostMinor: cost.totalFinishedCostMinor,
          unitFinishedCostMinor: cost.unitFinishedCostMinor,
          consumedSummary,
          allSplits,
        });
      },
    });

    const assemblyJob = hideCost ? { ...result, totalCost: 0, unitCost: 0, wastageLoss: 0 } : result;

    return { assemblyJob, replayed };
  });
}
