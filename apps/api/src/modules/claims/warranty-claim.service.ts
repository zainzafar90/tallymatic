import { resolveBranchQuarantineWarehouseTx } from '../inventory/quarantine-warehouse.js';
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
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import {
  buildCreditClaimJournalLines,
  buildClaimStockJournalLines,
} from './claim-journal.js';
import { applyClaimCreditSlicesTx, persistClaimAndClearingsTx } from './claim-persistence.js';
import { createQuarantineStockLotTx } from './claim-quarantine.js';
import { loadAndValidateClaimTargetTx } from './claim-validation.js';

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

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId, input.branchId);
        const branchId = input.branchId ?? defaults.branchId;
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

        const { approvedAmountMinor, carryingCostMinor } = target;
        const physicalReturn = input.resolution === 'direct_swap' || input.resolution === 'invoice_credit';
        const needsSupplierRma = physicalReturn && target.eligibility.supplierRmaRecoverable;
        let replacementCostMinor = 0n;
        let journalLinesToPost: JournalLineInput[] = [];
        let sliceAdjustment: ClaimSliceAdjustmentResult | null = null;
        let swapSplits: LayerConsumptionSplit[] = [];

        if (input.resolution === 'direct_swap') {
          const swapMethod =
            target.product.trackShelfExpiry || target.product.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
          const { consumed } = await consumeInventoryTx(tx, {
            productId: target.product.id, warehouseId: defaults.mainWarehouseId, qty: input.qty,
            method: swapMethod, pinnedLotId: input.replacementLotId, issueDate: input.claimDate, excludeExpired: true,
          });

          swapSplits = consumed.splits;
          replacementCostMinor = consumed.totalCostMinor;
        } else {
          sliceAdjustment = await applyClaimCreditSlicesTx(tx, {
            invoice: target.invoice,
            lockedSlices,
            claimedUnitId: target.line.businessUnitId,
            approvedAmountMinor,
            surplusMode: input.surplusMode,
          });
          await assertSettlementAvailableTx(tx, 'SI', [target.invoice.id], input.claimDate);
          journalLinesToPost = buildCreditClaimJournalLines({
            claimNumber,
            claimDate: input.claimDate,
            productName: target.product.name,
            customerId: input.customerId,
            businessUnitId: target.line.businessUnitId,
            directCashAccountCode,
            approvedAmountMinor,
            sliceAdjustment,
          });
        }

        if (physicalReturn) {
          journalLinesToPost.push(...buildClaimStockJournalLines({
            claimNumber, productId: target.product.id, businessUnitId: target.line.businessUnitId,
            carryingCostMinor, replacementCostMinor, isSupplierRecoverable: needsSupplierRma,
          }));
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

        const quarantineLotId = needsSupplierRma
          ? await createQuarantineStockLotTx(tx, {
              organizationId: input.organizationId,
              productId: target.product.id,
              warehouseId: await resolveBranchQuarantineWarehouseTx(tx, input.organizationId, branchId, input.quarantineWarehouseId),
              serialNumber: target.line.serialNumber,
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
          sharedTillRefundMinor: directCashAccountCode ? 0n : (sliceAdjustment?.cashRefundMinor ?? 0n),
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
