import { and, asc, count, desc, eq, getTableColumns, isNull, notInArray, sum } from 'drizzle-orm';
import {
  accounts,
  assemblyJobs,
  boms,
  businessUnits,
  inventoryCostLayers,
  landedCosts,
  lettersOfCredit,
  organizations,
  products,
  projects,
  stockLots,
  supplierBills,
  suppliers,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { landedCostBlocker } from './landed-cost-sources.js';

export async function getManufacturingOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const today = todayIsoDate();
      const [
        [jobs], [landed], [exposure],
        bomRows, jobRows, lndRows, lcRows, layerRows, lotRows, billRows, prodRows, whRows, supRows, acctRows, unitRows, projRows, orgRows, hideCost,
      ] = await Promise.all([
        tx.select({ total: count() }).from(assemblyJobs).where(eq(assemblyJobs.organizationId, organizationId)),
        tx.select({ total: sum(landedCosts.totalChargesMinor) }).from(landedCosts).where(eq(landedCosts.organizationId, organizationId)),
        tx.select({ total: sum(lettersOfCredit.baseAmountMinor) }).from(lettersOfCredit)
          .where(and(eq(lettersOfCredit.organizationId, organizationId), notInArray(lettersOfCredit.status, ['settled', 'cancelled']))),
        tx.select().from(boms).orderBy(asc(boms.code)),
        tx.select().from(assemblyJobs).orderBy(desc(assemblyJobs.jobDate), desc(assemblyJobs.createdAt)).limit(40),
        tx.select({ ...getTableColumns(landedCosts), lcNumber: lettersOfCredit.lcNumber }).from(landedCosts)
          .leftJoin(lettersOfCredit, eq(lettersOfCredit.id, landedCosts.lcId))
          .orderBy(desc(landedCosts.date), desc(landedCosts.createdAt)).limit(40),
        tx.select().from(lettersOfCredit).orderBy(desc(lettersOfCredit.openDate), desc(lettersOfCredit.createdAt)).limit(40),
        tx.select().from(inventoryCostLayers).where(isNull(landedCostBlocker(tx, today)))
          .orderBy(desc(inventoryCostLayers.layerDate), asc(inventoryCostLayers.createdAt)).limit(60),
        tx.select().from(stockLots),
        tx.select({ id: supplierBills.id, billNumber: supplierBills.billNumber, shipmentRef: supplierBills.shipmentRef }).from(supplierBills),
        tx.select().from(products).orderBy(asc(products.name)),
        tx.select().from(warehouses).orderBy(asc(warehouses.code)),
        tx.select().from(suppliers).orderBy(asc(suppliers.businessName)),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
        tx.select().from(projects).orderBy(asc(projects.code)),
        tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);
      const baseCurrency = (orgRows[0]?.baseCurrency ?? 'PKR').toUpperCase();
      const baseDigits = CURRENCY_BY_CODE.get(baseCurrency)?.minorDigits ?? 2;

      const prodNameById = new Map(prodRows.map((p) => [p.id, p.name]));
      const whById = new Map(whRows.map((w) => [w.id, w]));
      const supNameById = new Map(supRows.map((s) => [s.id, s.businessName]));
      const lotCodeById = new Map(lotRows.map((l) => [l.id, l.lotCode]));
      const billById = new Map(billRows.map((b) => [b.id, b]));
      const activeBoms = bomRows.filter(bom => bom.status === 'active');
      const bomCodeById = new Map(bomRows.map((b) => [b.id, b.code]));

      const m = (val: bigint, digits = baseDigits) => (hideCost ? 0 : minorToNumber(val, digits));

      return {
        today, baseCurrency,
        hideCostAndMargin: hideCost,
        summary: {
          bomCount: activeBoms.length,
          assemblyJobCount: jobs?.total ?? 0,
          totalLandedCharges: m(BigInt(landed?.total ?? '0')),
          openLcExposureBase: m(BigInt(exposure?.total ?? '0')),
        },
        boms: activeBoms.map((b) => ({
          id: b.id,
          code: b.code,
          name: b.name || b.code,
          finishedProductId: b.finishedProductId,
          finishedProductName: prodNameById.get(b.finishedProductId) ?? 'Product',
          yieldQtyBase: Number(b.yieldQtyBase),
          laborCost: m(b.laborCostMinor),
          overheadCost: m(b.overheadCostMinor),
          expectedWastagePct: b.expectedWastageBps / 100,
          componentCount: b.componentsJson.length,
          components: b.componentsJson.map((c) => ({
            ...c,
            productName: prodNameById.get(c.productId) ?? 'Component',
          })),
        })),
        assemblyJobs: jobRows.map((j) => ({
          id: j.id,
          jobNumber: j.jobNumber,
          jobDate: j.jobDate,
          bomCode: bomCodeById.get(j.bomId) ?? 'BOM',
          finishedProductName: prodNameById.get(j.finishedProductId) ?? 'Product',
          warehouseName: whById.get(j.warehouseId)?.name ?? 'Warehouse',
          qtyProduced: Number(j.qtyProducedBase),
          actualWastageQty: Number(j.actualWastageQtyBase),
          lotCode: j.outputLotId ? lotCodeById.get(j.outputLotId) ?? null : null,
          notes: j.notes,
          materialCost: m(j.materialCostMinor),
          wastageLoss: m(j.wastageLossMinor),
          laborCost: m(j.laborCostMinor),
          overheadCost: m(j.overheadCostMinor),
          totalCost: m(j.totalCostMinor),
          unitCost: m(j.unitCostMinor),
        })),
        landedCosts: lndRows.map((r) => ({
          id: r.id,
          voucherNo: r.voucherNo,
          lcId: r.lcId,
          lcNumber: r.lcNumber,
          reference: r.reference,
          shipmentRef: r.shipmentRef,
          date: r.date,
          allocationMethod: r.allocationMethod,
          totalCharges: m(r.totalChargesMinor),
          capitalized: m(r.capitalizedMinor),
          cogsCatchup: m(r.cogsCatchupMinor),
          layerCount: r.targetCostLayerIds.length,
        })),
        lettersOfCredit: lcRows.map((lc) => {
          const foreignDigits = CURRENCY_BY_CODE.get(lc.currencyCode.toUpperCase())?.minorDigits ?? 2;

          return {
            id: lc.id,
            lcNumber: lc.lcNumber,
            supplierId: lc.supplierId,
            supplierName: supNameById.get(lc.supplierId) ?? 'Supplier',
            currencyCode: lc.currencyCode,
            foreignAmount: m(lc.amountMinor, foreignDigits),
            exchangeRate: Number(lc.exchangeRate),
            baseAmount: m(lc.baseAmountMinor, baseDigits),
            marginDeposit: m(lc.marginDepositMinor, baseDigits),
            bankCharges: m(lc.bankChargesMinor, baseDigits),
            openDate: lc.openDate,
            maturityDate: lc.maturityDate,
            settledDate: lc.settledDate,
            shipmentRef: lc.shipmentRef,
            linkedBillId: lc.linkedBillId,
            status: lc.status,
          };
        }),
        eligibleCostLayers: layerRows
          .filter((l) => whById.get(l.warehouseId)?.warehouseType !== 'quarantine_claim')
          .map((l) => ({
            id: l.id,
            productId: l.productId,
            productName: prodNameById.get(l.productId) ?? 'Product',
            lotCode: l.lotId ? (lotCodeById.get(l.lotId) ?? 'LOT') : l.sourceType,
            shipmentRef: l.sourceId ? (billById.get(l.sourceId)?.shipmentRef ?? null) : null,
            billNumber: l.sourceId ? (billById.get(l.sourceId)?.billNumber ?? null) : null,
            layerDate: l.layerDate,
            qtyIn: Number(l.qtyInBase),
            qtyRemaining: Number(l.qtyRemainingBase),
            unitCost: m(l.unitCostMinor),
            landedPerUnit: m(l.landedCostPerUnitMinor),
          })),
        products: prodRows.map((p) => ({ id: p.id, code: p.code, name: p.name })),
        warehouses: whRows
          .filter((w) => w.status === 'active' && w.warehouseType !== 'quarantine_claim')
          .map((w) => ({ id: w.id, code: w.code, name: w.name })),
        suppliers: supRows.map((s) => ({ id: s.id, name: s.businessName })),
        bankAccounts: acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => ({ code: a.code, name: a.name })),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
        projects: projRows.filter((p) => p.status === 'active').map((p) => ({ id: p.id, code: p.code, name: p.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
