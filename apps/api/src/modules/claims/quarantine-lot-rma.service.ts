import { and, eq, notInArray } from 'drizzle-orm';
import {
  auditLogs, claims, products, salesInvoiceLines, stockLots, warehouses,
  withTenantTx, type TezAccountDb, type TezAccountTx,
} from '@tezaccount/db';
import type { SettleQuarantineLotInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { recordRmaCreditTx, recordQuarantineUsageTx } from './rma-credit-document.js';
import { toScaledQty } from './claim-validation.js';
import {
  createReplacementStockLotTx, formatScaledQty, relieveQuarantineLotTx,
  resolveEffectiveSupplierTx, resolveQuarantineBranchAndWarehouseTx, resolveRmaDebitAccount,
} from './quarantine-settlement.helper.js';

export interface SettleQuarantineLotCommand extends SettleQuarantineLotInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

async function resolveQuarantineLotUnitIdTx(
  tx: TezAccountTx,
  params: { organizationId: string; lot: typeof stockLots.$inferSelect; productDefaultUnitId: string | null; requestedUnitId?: string }
): Promise<string | undefined> {
  if (params.lot.sourceDocType === 'SC' && params.lot.sourceDocId) {
    const scLines = await tx.select({ businessUnitId: salesInvoiceLines.businessUnitId }).from(salesInvoiceLines)
      .where(and(
        eq(salesInvoiceLines.organizationId, params.organizationId),
        eq(salesInvoiceLines.invoiceId, params.lot.sourceDocId),
        eq(salesInvoiceLines.productId, params.lot.productId)
      ));
    const distinctUnits = [...new Set(scLines.map((l) => l.businessUnitId))];

    if (distinctUnits.length === 1 && distinctUnits[0]) {
      return distinctUnits[0];
    }

    if (distinctUnits.length > 1) {
      if (params.requestedUnitId && distinctUnits.includes(params.requestedUnitId)) {
        return params.requestedUnitId;
      }

      throw new DomainError('Quarantine lot came from a multi-division credit note; pass explicit businessUnitId', 400, 'AMBIGUOUS_QUARANTINE_UNIT');
    }
  }

  return params.requestedUnitId ?? params.productDefaultUnitId ?? undefined;
}

export async function settleQuarantineLot(db: TezAccountDb, input: SettleQuarantineLotCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'quarantine_lot_rma',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        replacementSerial: input.replacementSerial,
        lotId: input.lotId, settledDate: input.settledDate, outcome: input.outcome,
        ...(input.supplierId ? { supplierId: input.supplierId } : {}),
        ...(input.businessUnitId ? { businessUnitId: input.businessUnitId } : {}),
        ...(input.qty !== undefined ? { qty: input.qty } : {}),
        notes: input.notes ?? null,
      },
      statusCode: 200,
      execute: async () => {
        await assertDateNotLockedTx(tx, input.organizationId, input.actorId, input.settledDate);

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        const [lotMeta] = await tx.select().from(stockLots)
          .where(and(eq(stockLots.organizationId, input.organizationId), eq(stockLots.id, input.lotId))).for('update');

        if (!lotMeta) {
          throw new NotFoundError(`Quarantine lot not found: ${input.lotId}`);
        }

        const [wh] = await tx.select({ warehouseType: warehouses.warehouseType }).from(warehouses)
          .where(and(eq(warehouses.organizationId, input.organizationId), eq(warehouses.id, lotMeta.warehouseId))).limit(1);

        if (wh?.warehouseType !== 'quarantine_claim') {
          throw new DomainError('Target lot is not in a quarantine claim warehouse', 400, 'NOT_QUARANTINE_LOT');
        }

        const [openClaim] = await tx.select({ claimNumber: claims.claimNumber }).from(claims)
          .where(and(
            eq(claims.organizationId, input.organizationId), eq(claims.quarantineLotId, lotMeta.id),
            notInArray(claims.claimStatus, ['settled', 'rejected'])
          )).limit(1);

        if (openClaim) {
          throw new StateConflictError(`Quarantine lot is linked to open claim ${openClaim.claimNumber}; settle it via Supplier RMA`, 'CLAIM_LINKED_QUARANTINE_LOT');
        }

        const [product] = await tx.select().from(products)
          .where(and(eq(products.organizationId, input.organizationId), eq(products.id, lotMeta.productId)));

        if (!product) {
          throw new NotFoundError(`Product not found: ${lotMeta.productId}`);
        }

        const effectiveSupplierId = await resolveEffectiveSupplierTx(tx, input.organizationId, input.outcome, input.supplierId, lotMeta.supplierId);
        const businessUnitId = await resolveQuarantineLotUnitIdTx(tx, {
          organizationId: input.organizationId, lot: lotMeta, productDefaultUnitId: product.defaultBusinessUnitId,
          requestedUnitId: input.businessUnitId,
        });
        const relieved = await relieveQuarantineLotTx(tx, {
          organizationId: input.organizationId, lotId: lotMeta.id,
          qtyScaled: input.qty !== undefined ? toScaledQty(input.qty) : undefined,
          fallbackUnitCostMinor: product.purchaseCostMinor,
        });

        if (input.supplierId && !lotMeta.supplierId) {
          await tx.update(stockLots).set({ supplierId: effectiveSupplierId })
            .where(and(eq(stockLots.organizationId, input.organizationId), eq(stockLots.id, lotMeta.id)));
        }

        const { branchId, standardWarehouseId } = await resolveQuarantineBranchAndWarehouseTx(
          tx, input.organizationId, lotMeta.warehouseId, defaults.branchId, defaults.mainWarehouseId
        );
        const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'CLM', input.settledDate);
        const debitAccount = resolveRmaDebitAccount(input.outcome);
        const qtyBaseStr = formatScaledQty(relieved.relievedQtyScaled);
        const journal = relieved.relievedCostMinor > 0n
          ? await postJournalInTx(tx, {
              organizationId: input.organizationId, branchId, actorId: input.actorId, voucherType: 'CLM', voucherNo,
              entryDate: input.settledDate, reference: lotMeta.lotCode,
              memo: input.notes
                ? `Quarantine settlement ${input.outcome} (${lotMeta.lotCode}): ${input.notes}`
                : `Quarantine settlement ${input.outcome} (${lotMeta.lotCode})`,
              lines: [
                {
                  accountCode: debitAccount, description: `${voucherNo} quarantine ${input.outcome}`,
                  debitBaseMinor: relieved.relievedCostMinor, creditBaseMinor: 0n, businessUnitId,
                  partyType: effectiveSupplierId ? 'supplier' : undefined, partyId: effectiveSupplierId ?? undefined, productId: product.id,
                },
                {
                  accountCode: NOMINAL_CODES.QUARANTINE_STOCK, description: `${voucherNo} clear quarantine stock`,
                  debitBaseMinor: 0n, creditBaseMinor: relieved.relievedCostMinor, businessUnitId, productId: product.id,
                },
              ],
            })
          : null;

        const creditId = input.outcome === 'supplier_credit' && effectiveSupplierId && journal
          ? await recordRmaCreditTx(tx, {
              organizationId: input.organizationId, branchId, supplierId: effectiveSupplierId, settledDate: input.settledDate,
              reference: lotMeta.lotCode, journalId: journal.id, totalMinor: relieved.relievedCostMinor, relieved,
            })
          : undefined;

        if (!creditId) {
          await recordQuarantineUsageTx(tx, {
            organizationId: input.organizationId, settledDate: input.settledDate, journalId: journal?.id, relieved,
          });
        }

        if (input.outcome === 'supplier_replacement') {
          await createReplacementStockLotTx(tx, {
            originalSerial: relieved.qLot.serialNumber, replacementSerial: input.replacementSerial,
            organizationId: input.organizationId, productId: product.id, standardWarehouseId, supplierId: effectiveSupplierId,
            lotCode: `RMA-REPL-${voucherNo}`, settledDate: input.settledDate,
            freshWarrantyDays: product.defaultSupplierWarrantyDays ?? 90, sourceDocId: journal?.id ?? lotMeta.id,
            qtyBase: qtyBaseStr, qtyScaled: relieved.relievedQtyScaled, totalCostMinor: relieved.relievedCostMinor,
          });
        }

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId, actorId: input.actorId, eventType: 'post',
          entityType: 'quarantine_lot_rma', entityId: lotMeta.id,
          diffJson: { lotCode: lotMeta.lotCode, voucherNo, outcome: input.outcome, supplierId: effectiveSupplierId, qtyBase: qtyBaseStr, costMinor: relieved.relievedCostMinor.toString(), creditId, journalId: journal?.id ?? null },
        });

        return { lotId: lotMeta.id, lotCode: lotMeta.lotCode, voucherNo, outcome: input.outcome };
      },
    });

    return { ...result, replayed };
  });
}
