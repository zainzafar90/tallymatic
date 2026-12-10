import { and, desc, eq, ne, sql } from 'drizzle-orm';
import {
  inventoryCostLayers, products, supplierBills, suppliers, warehouses,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { canActorViewCostInsightTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export interface ProductCostInsightResult {
  productId: string;
  code: string;
  name: string;
  salePrice: number;
  catalogPurchaseCost: number;
  stockOnHand: number;
  avgCostOnHand: number | null;
  lastPurchase: {
    billId: string;
    billNumber: string;
    billDate: string;
    supplierName: string;
    qtyPurchased: number;
    unitPurchaseRate: number;
    landedCostPerUnit: number;
  } | null;
}

export async function getProductCostInsight(
  db: TezAccountDb,
  organizationId: string,
  productId: string,
  actor?: CostActorContext
): Promise<ProductCostInsightResult> {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const allowed = await canActorViewCostInsightTx(tx, organizationId, actor);

      if (!allowed) {
        throw new ForbiddenError('Cost and last-purchase insight is restricted for your role');
      }

      const [prod] = await tx
        .select({
          id: products.id,
          code: products.code,
          name: products.name,
          salePriceMinor: products.salePriceMinor,
          purchaseCostMinor: products.purchaseCostMinor,
        })
        .from(products)
        .where(and(eq(products.organizationId, organizationId), eq(products.id, productId)))
        .limit(1);

      if (!prod) {
        throw new NotFoundError(`Product not found: ${productId}`);
      }

      const [lastBillLayers, [stockAgg]] = await Promise.all([
        tx
          .select({
            billId: supplierBills.id,
            billNumber: supplierBills.billNumber,
            billDate: supplierBills.billDate,
            supplierName: suppliers.businessName,
            qtyInBase: inventoryCostLayers.qtyInBase,
            unitCostMinor: inventoryCostLayers.unitCostMinor,
            landedCostPerUnitMinor: inventoryCostLayers.landedCostPerUnitMinor,
          })
          .from(inventoryCostLayers)
          .innerJoin(
            supplierBills,
            and(
              eq(supplierBills.organizationId, organizationId),
              eq(supplierBills.id, inventoryCostLayers.sourceId),
              ne(supplierBills.status, 'voided')
            )
          )
          .leftJoin(
            suppliers,
            and(eq(suppliers.organizationId, organizationId), eq(suppliers.id, supplierBills.supplierId))
          )
          .where(
            and(
              eq(inventoryCostLayers.organizationId, organizationId),
              eq(inventoryCostLayers.productId, productId),
              eq(inventoryCostLayers.sourceType, 'VI')
            )
          )
          .orderBy(desc(supplierBills.billDate), desc(supplierBills.createdAt), desc(inventoryCostLayers.createdAt))
          .limit(1),
        tx
          .select({
            qtyRemaining: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase}), 0)`,
            totalValueMinor: sql<string>`COALESCE(SUM(${inventoryCostLayers.qtyRemainingBase} * (${inventoryCostLayers.unitCostMinor} + ${inventoryCostLayers.landedCostPerUnitMinor})), 0)`,
          })
          .from(inventoryCostLayers)
          .innerJoin(warehouses, and(eq(warehouses.organizationId, organizationId), eq(warehouses.id, inventoryCostLayers.warehouseId)))
          .where(
            and(
              eq(inventoryCostLayers.organizationId, organizationId),
              eq(inventoryCostLayers.productId, productId),
              sql`${inventoryCostLayers.qtyRemainingBase} > 0`,
              ne(warehouses.warehouseType, 'quarantine_claim')
            )
          ),
      ]);

      const lastLayer = lastBillLayers[0];
      const stockOnHand = Number(stockAgg?.qtyRemaining ?? 0);
      const totalValueMinorNum = Number(stockAgg?.totalValueMinor ?? 0);
      const avgCostOnHand = stockOnHand > 0 ? Math.round(totalValueMinorNum / stockOnHand) / 100 : null;

      return {
        productId: prod.id,
        code: prod.code,
        name: prod.name,
        salePrice: minorToNumber(prod.salePriceMinor),
        catalogPurchaseCost: minorToNumber(prod.purchaseCostMinor),
        stockOnHand,
        avgCostOnHand,
        lastPurchase: lastLayer
          ? {
              billId: lastLayer.billId,
              billNumber: lastLayer.billNumber,
              billDate: lastLayer.billDate,
              supplierName: lastLayer.supplierName ?? 'Supplier',
              qtyPurchased: Number(lastLayer.qtyInBase),
              unitPurchaseRate: minorToNumber(lastLayer.unitCostMinor),
              landedCostPerUnit: minorToNumber(lastLayer.landedCostPerUnitMinor),
            }
          : null,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
