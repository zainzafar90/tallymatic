import { and, eq } from 'drizzle-orm';
import {
  applyClaimCreditToSlices,
  transitionInvoiceSettlement,
  type ClaimSliceAdjustmentResult,
} from '@tezaccount/accounting-core';
import {
  auditLogs,
  businessUnits,
  claims,
  interUnitClearingEntries,
  invoiceUnitSlices,
  salesInvoices,
  type TezAccountTx,
} from '@tezaccount/db';
import type { ClaimStatus, LateClaimSurplusMode, MinorUnits } from '@tezaccount/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';

export async function applyClaimCreditSlicesTx(
  tx: TezAccountTx,
  params: {
    invoice: typeof salesInvoices.$inferSelect;
    lockedSlices: Array<typeof invoiceUnitSlices.$inferSelect>;
    claimedUnitId: string;
    approvedAmountMinor: MinorUnits;
    surplusMode: LateClaimSurplusMode;
  }
): Promise<ClaimSliceAdjustmentResult> {
  const unitRows = await tx.select().from(businessUnits);
  const rankById = new Map(unitRows.map((unit) => [unit.id, unit.priorityRank]));

  const sliceAdjustment = applyClaimCreditToSlices(
    params.lockedSlices.map((slice) => ({
      businessUnitId: slice.businessUnitId,
      priorityRank: rankById.get(slice.businessUnitId) ?? 100,
      originalAmountMinor: slice.originalAmountMinor,
      creditedAmountMinor: slice.creditedAmountMinor,
      paidAmountMinor: slice.paidAmountMinor,
      remainingAmountMinor: slice.remainingAmountMinor,
    })),
    params.claimedUnitId,
    params.approvedAmountMinor,
    params.surplusMode
  );

  for (const updated of sliceAdjustment.updatedSlices) {
    const dbSlice = params.lockedSlices.find((row) => row.businessUnitId === updated.businessUnitId);

    if (!dbSlice) {
      continue;
    }

    await tx
      .update(invoiceUnitSlices)
      .set({
        creditedAmountMinor: updated.creditedAmountMinor,
        paidAmountMinor: updated.paidAmountMinor,
        remainingAmountMinor: updated.remainingAmountMinor,
        updatedAt: new Date(),
      })
      .where(eq(invoiceUnitSlices.id, dbSlice.id));
  }

  const nextCredited = params.invoice.creditedMinor + params.approvedAmountMinor;
  const nextBalance = sliceAdjustment.updatedSlices.reduce((sum, slice) => sum + slice.remainingAmountMinor, 0n);
  const nextInvStatus = transitionInvoiceSettlement(
    params.invoice.status,
    { balanceDueMinor: nextBalance, paidMinor: params.invoice.paidMinor, creditedMinor: nextCredited },
    { isClaimCredit: true }
  );
  const updatedInv = await tx
    .update(salesInvoices)
    .set({ creditedMinor: nextCredited, balanceDueMinor: nextBalance, status: nextInvStatus })
    .where(and(eq(salesInvoices.id, params.invoice.id), eq(salesInvoices.status, params.invoice.status)))
    .returning({ id: salesInvoices.id });

  if (updatedInv.length === 0) {
    throw new StateConflictError(`Concurrent state change on ${params.invoice.invoiceNumber}`);
  }

  return sliceAdjustment;
}

export async function persistClaimAndClearingsTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    claimNumber: string;
    customerId: string;
    supplierId: string | null;
    invoiceId: string;
    invoiceNumber: string;
    invoiceLineId: string;
    businessUnitId: string;
    productId: string;
    lotId: string | null;
    quarantineLotId: string | null;
    serialNumber: string | null;
    carryingCostMinor: MinorUnits;
    claimDate: string;
    qty: number;
    resolution: string;
    surplusMode: string;
    approvedAmountMinor: MinorUnits;
    sharedTillRefundMinor: MinorUnits;
    claimStatus: ClaimStatus;
    warrantyStatusAtClaim: string;
    warrantyOverrideBy?: string;
    journalEntryId: string | null;
    reason: string;
    notes?: string | null;
    actorId?: string;
    sliceAdjustment: ClaimSliceAdjustmentResult | null;
  }
) {
  const [claim] = await tx
    .insert(claims)
    .values({
      organizationId: params.organizationId,
      claimNumber: params.claimNumber,
      direction: 'customer_claim',
      customerId: params.customerId,
      supplierId: params.supplierId,
      sourceInvoiceId: params.invoiceId,
      sourceInvoiceLineId: params.invoiceLineId,
      businessUnitId: params.businessUnitId,
      productId: params.productId,
      lotId: params.lotId,
      quarantineLotId: params.quarantineLotId, serialNumber: params.serialNumber,
      carryingCostMinor: params.carryingCostMinor,
      claimDate: params.claimDate,
      qtyBase: String(params.qty),
      resolution: params.resolution,
      surplusMode: params.surplusMode,
      approvedAmountMinor: params.approvedAmountMinor,
      customerCreditLeftoverMinor: params.sliceAdjustment?.customerCreditLeftoverMinor ?? 0n,
      cashRefundMinor: params.sliceAdjustment?.cashRefundMinor ?? 0n,
      claimStatus: params.claimStatus,
      warrantyStatusAtClaim: params.warrantyStatusAtClaim,
      warrantyOverrideBy: params.warrantyOverrideBy,
      journalEntryId: params.journalEntryId,
      reason: params.reason,
      notes: params.notes ?? null,
    })
    .returning();

  if (!claim) {
    throw new DomainError('Failed to persist warranty claim', 500, 'CLAIM_INSERT_FAILED');
  }

  if (params.sliceAdjustment && params.sliceAdjustment.crossOffsets.length > 0) {
    await tx.insert(interUnitClearingEntries).values(
      params.sliceAdjustment.crossOffsets.map((offset) => ({
        organizationId: params.organizationId,
        entryDate: params.claimDate,
        reason: 'late_claim_cross_offset',
        fromUnitId: offset.fromBusinessUnitId,
        toUnitId: offset.toBusinessUnitId,
        amountMinor: offset.amountMinor,
        sourceEntityType: 'claim',
        sourceEntityId: claim.id,
        journalEntryId: params.journalEntryId,
        notes: `${params.claimNumber} on ${params.invoiceNumber}`,
      }))
    );
  }

  if (params.sharedTillRefundMinor > 0n) {
    await tx.insert(interUnitClearingEntries).values({
      organizationId: params.organizationId, entryDate: params.claimDate, reason: 'claim_refund_clearing',
      fromUnitId: params.businessUnitId, toUnitId: null, amountMinor: params.sharedTillRefundMinor,
      sourceEntityType: 'claim', sourceEntityId: claim.id, journalEntryId: params.journalEntryId,
      notes: `${params.claimNumber} on ${params.invoiceNumber}`,
    });
  }

  await tx.insert(auditLogs).values({
    organizationId: params.organizationId,
    actorId: params.actorId,
    eventType: 'post',
    entityType: 'claim',
    entityId: claim.id,
    diffJson: {
      claimNumber: params.claimNumber,
      resolution: params.resolution,
      approvedAmountMinor: params.approvedAmountMinor.toString(),
    },
  });

  return claim;
}
