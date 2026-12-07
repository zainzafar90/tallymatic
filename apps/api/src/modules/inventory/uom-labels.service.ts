import { and, asc, desc, eq } from 'drizzle-orm';
import {
  auditLogs,
  products,
  productUoms,
  stockLots,
  stockTransfers,
  uoms,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import {
  minorStringToBigInt,
  minorToNumber,
  toMinor,
  type CreateUomInput,
  type UpsertProductUomInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export async function getWarehousesAndUomsOverview(
  db: TallymaticDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [whRows, prodRows, uomRows, prodUomRows, lotRows, transferRows, hideCost] = await Promise.all([
        tx.select().from(warehouses).orderBy(asc(warehouses.code)),
        tx.select().from(products).orderBy(asc(products.name)),
        tx.select().from(uoms).orderBy(asc(uoms.code)),
        tx.select().from(productUoms),
        tx.select().from(stockLots).orderBy(asc(stockLots.receivedDate)),
        tx.select().from(stockTransfers).orderBy(desc(stockTransfers.transferDate), desc(stockTransfers.createdAt)).limit(50),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);

      const whNameById = new Map(whRows.map((w) => [w.id, w.name]));
      const quarantineWhIds = new Set(whRows.filter((w) => w.warehouseType === 'quarantine_claim').map((w) => w.id));
      const prodById = new Map(prodRows.map((p) => [p.id, p]));
      const uomById = new Map(uomRows.map((u) => [u.id, u]));

      const qtyByWh = new Map<string, number>();

      for (const lot of lotRows) {
        const rem = Number(lot.qtyRemainingBase);

        if (rem > 0) {
          qtyByWh.set(lot.warehouseId, (qtyByWh.get(lot.warehouseId) ?? 0) + rem);
        }
      }

      const labels = lotRows
        .filter((lot) => Number(lot.qtyRemainingBase) > 0 && !quarantineWhIds.has(lot.warehouseId))
        .slice(0, 500)
        .map((lot) => {
          const prod = prodById.get(lot.productId);
          const code = prod?.code ?? 'SKU';

          return {
            lotId: lot.id,
            productId: lot.productId,
            productCode: code,
            productName: prod?.name ?? 'Product',
            barcode: prod?.barcode ?? code,
            lotCode: lot.lotCode,
            warehouseName: whNameById.get(lot.warehouseId) ?? 'Warehouse',
            qtyRemaining: Number(lot.qtyRemainingBase),
            supplierWarrantyUntil: lot.supplierWarrantyUntil,
            salePrice: prod ? minorToNumber(prod.salePriceMinor) : 0,
            qrPayload: `TM|${code}|${lot.lotCode}|${lot.supplierWarrantyUntil ?? 'NONE'}`,
          };
        });

      return {
        today: todayIsoDate(),
        hideCostAndMargin: hideCost,
        warehouses: whRows.map((w) => ({
          id: w.id,
          code: w.code,
          name: w.name,
          warehouseType: w.warehouseType,
          isDefault: w.isDefault,
          status: w.status,
          totalUnitsOnHand: Number((qtyByWh.get(w.id) ?? 0).toFixed(4)),
        })),
        uoms: uomRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
        productUoms: prodUomRows.map((pu) => ({
          id: pu.id,
          productId: pu.productId,
          productName: prodById.get(pu.productId)?.name ?? 'Product',
          uomId: pu.uomId,
          uomCode: uomById.get(pu.uomId)?.code ?? 'UOM',
          conversionFactor: Number(pu.conversionFactor),
          salePrice: pu.salePriceMinor !== null ? minorToNumber(pu.salePriceMinor) : null,
        })),
        transfers: transferRows.map((tr) => ({
          id: tr.id,
          transferNumber: tr.transferNumber,
          transferDate: tr.transferDate,
          fromWarehouseName: whNameById.get(tr.fromWarehouseId) ?? 'Source',
          toWarehouseName: whNameById.get(tr.toWarehouseId) ?? 'Dest',
          productName: prodById.get(tr.productId)?.name ?? 'Product',
          qtyBase: Number(tr.qtyBase),
          totalCost: hideCost ? 0 : minorToNumber(tr.totalCostMinor),
          notes: tr.notes,
        })),
        products: prodRows.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          baseUomId: p.baseUomId,
          salePrice: minorToNumber(p.salePriceMinor),
        })),
        labels,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function createUom(
  db: TallymaticDb,
  input: CreateUomInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [created] = await tx
      .insert(uoms)
      .values({ organizationId: input.organizationId, code: input.code.toUpperCase(), name: input.name })
      .returning();

    if (!created) {
      throw new DomainError('Failed to create UOM', 500, 'UOM_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'uom',
      entityId: created.id,
      diffJson: { code: created.code, name: created.name },
    });

    return { uom: { id: created.id, code: created.code, name: created.name } };
  });
}

export async function upsertProductUom(
  db: TallymaticDb,
  input: UpsertProductUomInput & { organizationId: string; productId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [[product], [uomRow]] = await Promise.all([
      tx.select().from(products).where(and(eq(products.id, input.productId), eq(products.organizationId, input.organizationId))).limit(1),
      tx.select().from(uoms).where(and(eq(uoms.id, input.uomId), eq(uoms.organizationId, input.organizationId))).limit(1),
    ]);

    if (!product || !uomRow) {
      throw new NotFoundError('Product or UOM not found');
    }

    let priceMinor: bigint | null = null;

    if (input.salePriceMinor !== undefined) {
      priceMinor = minorStringToBigInt(input.salePriceMinor);
    } else if (input.salePriceMajor !== undefined) {
      priceMinor = toMinor(input.salePriceMajor);
    }

    const [saved] = await tx
      .insert(productUoms)
      .values({
        organizationId: input.organizationId,
        productId: product.id,
        uomId: uomRow.id,
        conversionFactor: input.conversionFactor.toFixed(6),
        salePriceMinor: priceMinor,
      })
      .onConflictDoUpdate({
        target: [productUoms.productId, productUoms.uomId],
        set: { conversionFactor: input.conversionFactor.toFixed(6), salePriceMinor: priceMinor },
      })
      .returning();

    return {
      productUom: saved
        ? {
            id: saved.id,
            productId: saved.productId,
            uomId: saved.uomId,
            conversionFactor: Number(saved.conversionFactor),
            salePriceMinor: saved.salePriceMinor?.toString() ?? null,
          }
        : null,
    };
  });
}
