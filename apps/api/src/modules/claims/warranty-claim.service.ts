import { and, asc, eq } from 'drizzle-orm';
import {
  claimMachine,
  transition,
  type ClaimSliceAdjustmentResult,
  type JournalLineInput,
  type LayerConsumptionSplit,
} from '@tezaccount/accounting-core';
import {
  accounts,
  businessUnits,
  costLayerConsumptions,
  invoiceUnitSlices,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { LogWarrantyClaimInput } from '@tezaccount/shared';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import {
  buildCreditClaimJournalLines,
  buildSwapClaimJournalLines,
} from './claim-journal.js';
import { applyClaimCreditSlicesTx, persistClaimAndClearingsTx } from './claim-persistence.js';
import { createQuarantineStockLotTx } from './claim-quarantine.js';
import {
  loadAndValidateClaimTargetTx,
  resolveApprovedClaimAmountMinor,
} from './claim-validation.js';

export interface LogClaimCommand extends LogWarrantyClaimInput {
  organizationId: string;
  branchId?: string;
  quarantineWarehouseId?: string;
  actorId?: string;
  actorCanOverrideWarranty?: boolean;
  idempotencyKey?: string;
}

export async function logWarrantyClaim(db: TezAccountDb, input: LogClaimCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, statusCode, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'warranty_claim',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        branchId: input.branchId ?? null, quarantineWarehouseId: input.quarantineWarehouseId ?? null,
        customerId: input.customerId, invoiceId: input.invoiceId, invoiceLineId: input.invoiceLineId,
        claimDate: input.claimDate, qty: input.qty, resolution: input.resolution,
        approvedAmountMajor: input.approvedAmountMajor ?? null, approvedAmountMinor: input.approvedAmountMinor ?? null,
        surplusMode: input.surplusMode, replacementLotId: input.replacementLotId ?? null,
        managerOverrideExpired: input.managerOverrideExpired, reason: input.reason, notes: input.notes ?? null,
      },
      statusCode: 201,
      execute: async () => {
        await assertDateNotLockedTx(tx, input.organizationId, input.actorId, input.claimDate);

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        const branchId = input.branchId ?? defaults.branchId;
        const quarantineWhId = input.quarantineWarehouseId ?? defaults.quarantineWarehouseId;
        const target = await loadAndValidateClaimTargetTx(tx, input);
        const claimNumber = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'CLM');
        const [claimedUnit] = await tx.select({ defaultCashAccountId: businessUnits.defaultCashAccountId })
          .from(businessUnits).where(eq(businessUnits.id, target.line.businessUnitId));
        const [cashAcct] = claimedUnit?.defaultCashAccountId
          ? await tx.select({ code: accounts.code }).from(accounts).where(and(
              eq(accounts.id, claimedUnit.defaultCashAccountId), eq(accounts.organizationId, input.organizationId),
              eq(accounts.isBankOrCash, true), eq(accounts.allowPaymentReceipt, true), eq(accounts.status, 'active')
            ))
          : [];
        const directCashAccountCode = cashAcct?.code;
        const lockedSlices = await tx.select().from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, target.invoice.id)))
          .orderBy(asc(invoiceUnitSlices.id))
          .for('update');

        let carryingCostMinor = target.baseCarryingCostMinor;
        let journalLinesToPost: JournalLineInput[];
        let approvedAmountMinor = 0n;
        let sliceAdjustment: ClaimSliceAdjustmentResult | null = null;
        let swapSplits: LayerConsumptionSplit[] = [];

        if (input.resolution === 'direct_swap') {
          const swapMethod =
            target.product.trackShelfExpiry || target.product.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
          const { consumed } = await consumeInventoryTx(tx, {
            productId: target.product.id, warehouseId: defaults.mainWarehouseId, qty: input.qty,
            method: swapMethod, pinnedLotId: input.replacementLotId, excludeExpiredAsOf: input.claimDate,
          });

          swapSplits = consumed.splits;
          carryingCostMinor = consumed.totalCostMinor;
          journalLinesToPost = buildSwapClaimJournalLines({
            claimNumber,
            productId: target.product.id,
            productName: target.product.name,
            businessUnitId: target.line.businessUnitId,
            totalCostMinor: consumed.totalCostMinor,
            isSupplierRecoverable: target.eligibility.supplierRmaRecoverable,
          });
        } else {
          approvedAmountMinor = resolveApprovedClaimAmountMinor(
            input,
            target.line,
            target.qtyScaled,
            target.lineQtyScaled,
            target.creditedSoFar, target.priorQtyScaled
          );
          sliceAdjustment = await applyClaimCreditSlicesTx(tx, {
            invoice: target.invoice,
            lockedSlices,
            claimedUnitId: target.line.businessUnitId,
            approvedAmountMinor,
            surplusMode: input.surplusMode,
          });
          journalLinesToPost = buildCreditClaimJournalLines({
            claimNumber,
            claimDate: input.claimDate,
            resolution: input.resolution,
            productId: target.product.id,
            productName: target.product.name,
            customerId: input.customerId,
            businessUnitId: target.line.businessUnitId,
            directCashAccountCode,
            approvedAmountMinor,
            totalCostMinor: carryingCostMinor,
            isSupplierRecoverable: target.eligibility.supplierRmaRecoverable,
            sliceAdjustment,
          });
        }

        const journal = journalLinesToPost.length > 0
          ? await postJournalInTx(tx, {
              organizationId: input.organizationId,
              branchId,
              actorId: input.actorId,
              voucherType: 'CLM',
              voucherNo: claimNumber,
              entryDate: input.claimDate,
              reference: target.invoice.invoiceNumber,
              memo: `Claim ${claimNumber}: ${input.reason}`,
              lines: journalLinesToPost,
            })
          : null;

        /* Create quarantine lot for supplier-recoverable physical stock */
        const needsSupplierRma =
          target.eligibility.supplierRmaRecoverable &&
          (input.resolution === 'direct_swap' || input.resolution === 'invoice_credit') &&
          target.product.productType !== 'service';
        const quarantineLotId = needsSupplierRma
          ? await createQuarantineStockLotTx(tx, {
              organizationId: input.organizationId,
              productId: target.product.id,
              warehouseId: quarantineWhId, serialNumber: target.line.serialNumber,
              supplierId: target.actualSupplierId,
              claimNumber,
              claimDate: input.claimDate,
              supplierWarrantyUntil: target.line.lotSupplierWarrantyUntil,
              journalId: journal?.id ?? target.invoice.id,
              qty: input.qty,
              carryingCostMinor,
            })
          : null;

        const nextClaimStatus = transition(
          claimMachine,
          'logged',
          needsSupplierRma ? 'APPROVE' : 'RESOLVE_CUSTOMER',
          {
            warrantyEligible: target.eligibility.customerWarrantyValid,
            managerOverride: target.overrideAuthorized,
          }
        ).to;

        const claim = await persistClaimAndClearingsTx(tx, {
          organizationId: input.organizationId, claimNumber, customerId: input.customerId,
          supplierId: target.actualSupplierId, invoiceId: target.invoice.id,
          invoiceNumber: target.invoice.invoiceNumber, invoiceLineId: target.line.id,
          businessUnitId: target.line.businessUnitId, productId: target.product.id,
          lotId: target.line.lotId, serialNumber: target.line.serialNumber, quarantineLotId, carryingCostMinor, claimDate: input.claimDate,
          qty: input.qty, resolution: input.resolution, surplusMode: input.surplusMode,
          approvedAmountMinor, claimStatus: nextClaimStatus, warrantyStatusAtClaim: target.warrantyStatusAtClaim,
          warrantyOverrideBy: target.overrideAuthorized ? input.actorId : undefined,
          journalEntryId: journal?.id ?? null, reason: input.reason, notes: input.notes?.trim() || null, actorId: input.actorId, sliceAdjustment,
        });

        if (swapSplits.length > 0) {
          await tx.insert(costLayerConsumptions).values(
            swapSplits.map((sp) => ({
              organizationId: input.organizationId, costLayerId: sp.layerId, consumerType: 'CLM' as const,
              consumerId: claim.id, qtyConsumedBase: String(sp.qtyConsumed),
              unitTotalCostMinor: sp.unitTotalCostMinor, totalCostMinor: sp.totalCostMinor, journalEntryId: journal?.id ?? null,
            }))
          );
        }

        return { claimId: claim.id, claimNumber: claim.claimNumber, eligibilityStatus: target.eligibility.status };
      },
    });

    return {
      claim: { id: result.claimId, claimNumber: result.claimNumber },
      eligibility: { status: result.eligibilityStatus },
      statusCode,
      replayed,
    };
  });
}
