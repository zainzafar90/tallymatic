import { and, eq } from 'drizzle-orm';
import { addDaysIso, claimMachine, transition } from '@tallymatic/accounting-core';
import {
  auditLogs,
  claims,
  inventoryCostLayers,
  products,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { ClaimStatus, SettleSupplierRmaInput } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { toScaledQty } from './claim-validation.js';

export interface SettleRmaCommand extends SettleSupplierRmaInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

const QTY_SCALE = 10000n;

function resolveRmaDebitAccount(outcome: SettleSupplierRmaInput['outcome']): string {
  if (outcome === 'supplier_replacement') {
    return NOMINAL_CODES.STOCK;
  }

  if (outcome === 'supplier_credit') {
    return NOMINAL_CODES.TRADE_CREDITORS;
  }

  return NOMINAL_CODES.WARRANTY_EXPENSE;
}

function formatScaledQty(scaled: bigint): string {
  const whole = scaled / QTY_SCALE;
  const frac = String(scaled % QTY_SCALE).padStart(4, '0');

  return `${whole}.${frac}`;
}

export async function settleSupplierRma(db: TallymaticDb, input: SettleRmaCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'supplier_rma',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        claimId: input.claimId,
        settledDate: input.settledDate,
        outcome: input.outcome,
        notes: input.notes ?? null,
      },
      statusCode: 200,
      execute: async () => {
        await assertDateNotLockedTx(tx, input.organizationId, input.actorId, input.settledDate);

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        const [claim] = await tx.select().from(claims).where(eq(claims.id, input.claimId)).for('update');

        if (!claim) {
          throw new NotFoundError(`Claim not found: ${input.claimId}`);
        }

        const nextTransition = transition(claimMachine, claim.claimStatus as ClaimStatus, 'SETTLE_RMA', {
          warrantyEligible: true,
          hasRmaOutcome: true,
        });
        const [product] = await tx.select().from(products).where(eq(products.id, claim.productId));

        if (!product) {
          throw new NotFoundError(`Product not found: ${claim.productId}`);
        }

        const qtyScaled = toScaledQty(claim.qtyBase);
        const fallbackCost = claim.carryingCostMinor > 0n
          ? claim.carryingCostMinor
          : (product.purchaseCostMinor * qtyScaled + QTY_SCALE / 2n) / QTY_SCALE;
        const totalCostMinor = claim.quarantineLotId ? claim.carryingCostMinor : fallbackCost;

        /* Relieve exact quarantine lot created when claim booked 230102 */
        if (claim.quarantineLotId) {
          const [qLot] = await tx
            .select()
            .from(stockLots)
            .where(eq(stockLots.id, claim.quarantineLotId))
            .for('update');
          const availScaled = qLot ? toScaledQty(qLot.qtyRemainingBase) : 0n;

          if (!qLot || availScaled < qtyScaled) {
            throw new DomainError('Quarantine lot has insufficient quantity to settle RMA', 409, 'QUARANTINE_DEPLETED');
          }

          const nextLotScaled = availScaled - qtyScaled;
          const nextLotQtyStr = formatScaledQty(nextLotScaled);

          await tx
            .update(stockLots)
            .set({ qtyRemainingBase: nextLotQtyStr })
            .where(eq(stockLots.id, qLot.id));

          await tx
            .update(inventoryCostLayers)
            .set({
              qtyRemainingBase: nextLotQtyStr,
              remainingCostMinor: nextLotScaled === 0n ? 0n : null,
            })
            .where(eq(inventoryCostLayers.lotId, qLot.id));
        }

        const debitAccount = resolveRmaDebitAccount(input.outcome);
        const journal = totalCostMinor > 0n
          ? await postJournalInTx(tx, {
              organizationId: input.organizationId,
              branchId: defaults.branchId,
              actorId: input.actorId,
              voucherType: 'CLM',
              entryDate: input.settledDate,
              reference: claim.claimNumber,
              memo: `Supplier RMA ${input.outcome} for ${claim.claimNumber}`,
              lines: [
                {
                  accountCode: debitAccount,
                  description: `${claim.claimNumber} RMA ${input.outcome}`,
                  debitBaseMinor: totalCostMinor,
                  creditBaseMinor: 0n,
                  businessUnitId: claim.businessUnitId,
                  partyType: claim.supplierId ? 'supplier' : undefined,
                  partyId: claim.supplierId ?? undefined,
                  productId: product.id,
                },
                {
                  accountCode: NOMINAL_CODES.QUARANTINE_STOCK,
                  description: `${claim.claimNumber} clear quarantine stock`,
                  debitBaseMinor: 0n,
                  creditBaseMinor: totalCostMinor,
                  businessUnitId: claim.businessUnitId,
                  productId: product.id,
                },
              ],
            })
          : null;

        if (input.outcome === 'supplier_replacement') {
          const freshWarrantyDays = product.defaultSupplierWarrantyDays ?? 90;
          const unitCostMinor = qtyScaled > 0n ? (totalCostMinor * QTY_SCALE) / qtyScaled : 0n;
          const [newLot] = await tx
            .insert(stockLots)
            .values({
              organizationId: input.organizationId,
              productId: product.id,
              warehouseId: defaults.mainWarehouseId,
              supplierId: claim.supplierId,
              lotCode: `RMA-REPL-${claim.claimNumber}`,
              receivedDate: input.settledDate,
              supplierWarrantyUntil: addDaysIso(input.settledDate, freshWarrantyDays),
              sourceDocType: 'CLM',
              sourceDocId: claim.id,
              qtyReceivedBase: claim.qtyBase,
              qtyRemainingBase: claim.qtyBase,
            })
            .returning();

          if (newLot) {
            await tx.insert(inventoryCostLayers).values({
              organizationId: input.organizationId,
              productId: product.id,
              warehouseId: defaults.mainWarehouseId,
              lotId: newLot.id,
              layerDate: input.settledDate,
              sourceType: 'CLM',
              sourceId: claim.id,
              qtyInBase: claim.qtyBase,
              qtyRemainingBase: claim.qtyBase,
              unitCostMinor,
              remainingCostMinor: totalCostMinor,
            });
          }
        }

        const updated = await tx
          .update(claims)
          .set({ claimStatus: nextTransition.to, resolution: input.outcome })
          .where(and(eq(claims.id, claim.id), eq(claims.claimStatus, nextTransition.from)))
          .returning({ id: claims.id });

        if (updated.length === 0) {
          throw new StateConflictError(`Concurrent state update on claim ${claim.claimNumber}`);
        }

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorId: input.actorId,
          eventType: 'post',
          entityType: 'supplier_rma',
          entityId: claim.id,
          diffJson: { claimNumber: claim.claimNumber, outcome: input.outcome, journalId: journal?.id ?? null },
        });

        return { claimNumber: claim.claimNumber, supplierRmaStatus: input.outcome };
      },
    });

    return { ...result, replayed };
  });
}
