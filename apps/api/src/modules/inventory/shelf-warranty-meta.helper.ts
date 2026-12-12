import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  claims,
  customers,
  inventoryCostLayers,
  salesInvoices,
  stockLots,
  type TezAccountTx,
} from '@tezaccount/db';
import { loadCreditLotUnitsTx } from '../sales/credit-lot-units.js';

const QTY_SCALE = 10000n;

function toScaled(raw: string): bigint {
  return BigInt(Math.round(Number(raw) * Number(QTY_SCALE)));
}

export interface QuarantineBoardMeta {
  unitByLotId: Map<string, string>;
  costValueByLotId: Map<string, bigint>;
  unitCostByLotId: Map<string, bigint>;
  docNumberById: Map<string, string>;
  customerNameById: Map<string, string>;
  claimByQuarantineLotId: Map<string, { id: string; claimNumber: string; isOpen: boolean }>;
  claimNumberByJournalId: Map<string, string>;
}

export async function loadShelfWarrantyMetaTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    lotRows: Array<typeof stockLots.$inferSelect>;
    layerRows: Array<typeof inventoryCostLayers.$inferSelect>;
    claimRows: Array<typeof claims.$inferSelect>;
  }
): Promise<QuarantineBoardMeta> {
  const costValueByLotId = new Map<string, bigint>();
  const unitCostByLotId = new Map<string, bigint>();

  for (const layer of params.layerRows) {
    if (!layer.lotId) {
      continue;
    }

    unitCostByLotId.set(layer.lotId, layer.unitCostMinor);
    const remScaled = toScaled(layer.qtyRemainingBase);

    if (remScaled <= 0n) {
      continue;
    }

    const layerCost =
      layer.remainingCostMinor ??
      ((layer.unitCostMinor + layer.landedCostPerUnitMinor) * remScaled + QTY_SCALE / 2n) / QTY_SCALE;

    costValueByLotId.set(layer.lotId, (costValueByLotId.get(layer.lotId) ?? 0n) + layerCost);
  }

  const scSourceIds = params.lotRows
    .filter((l) => l.sourceDocType === 'SC' && l.sourceDocId)
    .map((l) => l.sourceDocId as string);
  const claimInvIds = params.claimRows.map((c) => c.sourceInvoiceId).filter((id): id is string => Boolean(id));
  const allInvIds = [...new Set([...scSourceIds, ...claimInvIds])];
  const custIds = [...new Set(params.claimRows.map((c) => c.customerId).filter((id): id is string => Boolean(id)))];
  const lotIds = params.lotRows.map((l) => l.id);

  const [invRows, custRows, linkedClaims, unitByLotId] = await Promise.all([
    allInvIds.length > 0
      ? tx
          .select({ id: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber })
          .from(salesInvoices)
          .where(and(eq(salesInvoices.organizationId, params.organizationId), inArray(salesInvoices.id, allInvIds)))
      : Promise.resolve([]),
    custIds.length > 0
      ? tx
          .select({ id: customers.id, businessName: customers.businessName })
          .from(customers)
          .where(and(eq(customers.organizationId, params.organizationId), inArray(customers.id, custIds)))
      : Promise.resolve([]),
    lotIds.length > 0
      ? tx
          .select({
            id: claims.id,
            claimNumber: claims.claimNumber, businessUnitId: claims.businessUnitId,
            claimStatus: claims.claimStatus,
            quarantineLotId: claims.quarantineLotId,
            journalEntryId: claims.journalEntryId,
          })
          .from(claims)
          .where(
            and(
              eq(claims.organizationId, params.organizationId),
              isNotNull(claims.quarantineLotId),
              inArray(claims.quarantineLotId, lotIds)
            )
          )
      : Promise.resolve([]),
    loadCreditLotUnitsTx(tx, params.organizationId, params.lotRows),
  ]);

  const docNumberById = new Map(invRows.map((r) => [r.id, r.invoiceNumber]));
  const customerNameById = new Map(custRows.map((c) => [c.id, c.businessName]));
  const claimByQuarantineLotId = new Map<string, { id: string; claimNumber: string; isOpen: boolean }>();
  const claimNumberByJournalId = new Map<string, string>();

  for (const cl of linkedClaims) {
    if (cl.quarantineLotId) {
      unitByLotId.set(cl.quarantineLotId, cl.businessUnitId);
      claimByQuarantineLotId.set(cl.quarantineLotId, {
        id: cl.id,
        claimNumber: cl.claimNumber,
        isOpen: cl.claimStatus !== 'settled' && cl.claimStatus !== 'rejected',
      });
    }

    if (cl.journalEntryId) {
      claimNumberByJournalId.set(cl.journalEntryId, cl.claimNumber);
    }
  }

  return {
    unitByLotId, costValueByLotId,
    unitCostByLotId,
    docNumberById,
    customerNameById,
    claimByQuarantineLotId,
    claimNumberByJournalId,
  };
}
