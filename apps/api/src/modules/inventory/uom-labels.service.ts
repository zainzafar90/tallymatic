import { and, asc, eq } from 'drizzle-orm';
import {
  auditLogs,
  products,
  productUoms,
  stockLots,
  uoms,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import {
  minorStringToBigInt,
  minorToNumber,
  toMinor,
  type CreateUomInput,
  type UpsertProductUomInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export async function getWarehousesAndUomsOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [whRows, prodRows, uomRows, prodUomRows, lotRows, hideCost] = await Promise.all([
        tx.select().from(warehouses).orderBy(asc(warehouses.code)),
        tx.select().from(products).orderBy(asc(products.name)),
        tx.select().from(uoms).orderBy(asc(uoms.code)),
        tx.select().from(productUoms),
        tx.select().from(stockLots).orderBy(asc(stockLots.receivedDate)),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);

      const prodById = new Map(prodRows.map((p) => [p.id, p]));
      const uomById = new Map(uomRows.map((u) => [u.id, u]));

      const qtyByWh = new Map<string, number>();
      const qtyByProductWh = new Map<string, { productId: string; warehouseId: string; qty: number }>();

      for (const lot of lotRows) {
        const rem = Number(lot.qtyRemainingBase);

        if (rem > 0) {
          qtyByWh.set(lot.warehouseId, (qtyByWh.get(lot.warehouseId) ?? 0) + rem);

          const key = `${lot.productId}:${lot.warehouseId}`;
          const prior = qtyByProductWh.get(key)?.qty ?? 0;

          qtyByProductWh.set(key, { productId: lot.productId, warehouseId: lot.warehouseId, qty: prior + rem });
        }
      }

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
        products: prodRows.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          baseUomId: p.baseUomId,
          salePrice: minorToNumber(p.salePriceMinor),
        })),
        stockByLocation: [...qtyByProductWh.values()].map((r) => ({ ...r, qty: Number(r.qty.toFixed(4)) })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function createUom(
  db: TezAccountDb,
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
  db: TezAccountDb,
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
