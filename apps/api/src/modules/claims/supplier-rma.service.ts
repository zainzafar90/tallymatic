import { and, eq } from 'drizzle-orm';
import { claimMachine, transition } from '@tezaccount/accounting-core';
import {
  auditLogs,
  claims,
  products,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { ClaimStatus, SettleSupplierRmaInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { recordRmaCreditTx, recordQuarantineUsageTx } from './rma-credit-document.js';
import { toScaledQty } from './claim-validation.js';
import {
  createReplacementStockLotTx,
  relieveQuarantineLotTx,
  resolveEffectiveSupplierTx,
  resolveQuarantineBranchAndWarehouseTx,
  resolveRmaDebitAccount,
} from './quarantine-settlement.helper.js';

export interface SettleRmaCommand extends SettleSupplierRmaInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function settleSupplierRma(db: TezAccountDb, input: SettleRmaCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'supplier_rma',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        replacementSerial: input.replacementSerial,
        claimId: input.claimId,
        settledDate: input.settledDate,
        outcome: input.outcome,
        ...(input.supplierId ? { supplierId: input.supplierId } : {}),
        notes: input.notes ?? null,
      },
      statusCode: 200,
      execute: async () => {
        await assertDateNotLockedTx(tx, input.organizationId, input.actorId, input.settledDate);

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        const [claim] = await tx
          .select()
          .from(claims)
          .where(and(eq(claims.organizationId, input.organizationId), eq(claims.id, input.claimId)))
          .for('update');

        if (!claim) {
          throw new NotFoundError(`Claim not found: ${input.claimId}`);
        }

        const nextTransition = transition(claimMachine, claim.claimStatus as ClaimStatus, 'SETTLE_RMA', {
          hasRmaOutcome: true,
        });

        if (!claim.quarantineLotId) {
          throw new StateConflictError('Claim has no linked Quarantine Stock', 'RMA_STOCK_MISSING');
        }

        if (input.settledDate < claim.claimDate) {
          throw new DomainError('Settlement cannot precede the Claim', 400, 'RMA_DATE_INVALID');
        }

        const [product] = await tx
          .select()
          .from(products)
          .where(and(eq(products.organizationId, input.organizationId), eq(products.id, claim.productId)));

        if (!product) {
          throw new NotFoundError(`Product not found: ${claim.productId}`);
        }

        const effectiveSupplierId = await resolveEffectiveSupplierTx(
          tx,
          input.organizationId,
          input.outcome,
          input.supplierId,
          claim.supplierId
        );
        const qtyScaled = toScaledQty(claim.qtyBase);
        const relieved = await relieveQuarantineLotTx(tx, {
          settledDate: input.settledDate,
          organizationId: input.organizationId,
          lotId: claim.quarantineLotId,
          qtyScaled,
          fallbackUnitCostMinor: product.purchaseCostMinor,
        });
        const quarantineWhId = relieved.qLot.warehouseId;
        const totalCostMinor = relieved.relievedCostMinor > 0n ? relieved.relievedCostMinor : claim.carryingCostMinor;

        const { branchId, standardWarehouseId } = await resolveQuarantineBranchAndWarehouseTx(
          tx,
          input.organizationId,
          quarantineWhId,
          defaults.branchId,
          defaults.mainWarehouseId
        );
        const debitAccount = resolveRmaDebitAccount(input.outcome);
        const journal = totalCostMinor > 0n
          ? await postJournalInTx(tx, {
              organizationId: input.organizationId,
              branchId,
              actorId: input.actorId,
              voucherType: 'CLM',
              entryDate: input.settledDate,
              reference: claim.claimNumber,
              memo: input.notes
                ? `Supplier RMA ${input.outcome} for ${claim.claimNumber}: ${input.notes}`
                : `Supplier RMA ${input.outcome} for ${claim.claimNumber}`,
              lines: [
                {
                  accountCode: debitAccount,
                  description: `${claim.claimNumber} RMA ${input.outcome}`,
                  debitBaseMinor: totalCostMinor,
                  creditBaseMinor: 0n,
                  businessUnitId: claim.businessUnitId,
                  partyType: effectiveSupplierId ? 'supplier' : undefined,
                  partyId: effectiveSupplierId ?? undefined,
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

        const creditId = input.outcome === 'supplier_credit' && effectiveSupplierId && journal
          ? await recordRmaCreditTx(tx, {
              organizationId: input.organizationId, branchId, supplierId: effectiveSupplierId, settledDate: input.settledDate,
              reference: claim.claimNumber, journalId: journal.id, totalMinor: totalCostMinor, relieved,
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
            organizationId: input.organizationId,
            productId: product.id,
            standardWarehouseId,
            supplierId: effectiveSupplierId,
            lotCode: `RMA-REPL-${claim.claimNumber}`,
            settledDate: input.settledDate,
            freshWarrantyDays: product.defaultSupplierWarrantyDays ?? 90,
            sourceDocId: claim.id,
            qtyBase: claim.qtyBase,
            qtyScaled,
            totalCostMinor,
          });
        }

        const rmaNote = input.notes?.trim();
        let nextNotes = claim.notes;

        if (rmaNote) {
          nextNotes = claim.notes ? `${claim.notes} | RMA: ${rmaNote}` : rmaNote;
        }

        const updated = await tx
          .update(claims)
          .set({
            claimStatus: nextTransition.to,
            supplierRmaOutcome: input.outcome,
            supplierId: effectiveSupplierId,
            notes: nextNotes,
          })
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
          diffJson: {
            claimNumber: claim.claimNumber,
            outcome: input.outcome,
            supplierId: effectiveSupplierId,
            creditId, journalId: journal?.id ?? null,
            notes: input.notes ?? null,
          },
        });

        return { claimNumber: claim.claimNumber, supplierRmaStatus: input.outcome };
      },
    });

    return { ...result, replayed };
  });
}
