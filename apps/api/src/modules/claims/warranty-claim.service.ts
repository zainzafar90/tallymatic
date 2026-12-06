import { and, eq } from 'drizzle-orm';
import {
  applyClaimCreditToSlices,
  claimMachine,
  evaluateClaimEligibility,
  transition,
  transitionInvoiceSettlement,
  type JournalLineInput,
} from '@tallymatic/accounting-core';
import { StateConflictError } from '../../infra/idempotency.js';
import {
  auditLogs,
  businessUnits,
  claims,
  interUnitClearingEntries,
  invoiceUnitSlices,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { toMinor, type LogWarrantyClaimInput } from '@tallymatic/shared';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { buildCreditClaimJournalLines } from './claim-journal.js';

export interface LogClaimCommand extends LogWarrantyClaimInput {
  organizationId: string;
  branchId?: string;
  quarantineWarehouseId?: string;
}

export async function logWarrantyClaim(db: TallymaticDb, input: LogClaimCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const branchId = input.branchId ?? defaults.branchId;
    const quarantineWhId = input.quarantineWarehouseId ?? defaults.quarantineWarehouseId;

    const [invoice] = await tx.select().from(salesInvoices)
      .where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.customerId, input.customerId))).for('update');
    if (!invoice) throw new Error(`Invoice not found: ${input.invoiceId}`);

    const [line] = await tx.select().from(salesInvoiceLines)
      .where(and(eq(salesInvoiceLines.id, input.invoiceLineId), eq(salesInvoiceLines.invoiceId, invoice.id)));
    if (!line) throw new Error(`Invoice line not found: ${input.invoiceLineId}`);

    const [product] = await tx.select().from(products).where(eq(products.id, line.productId));
    if (!product) throw new Error(`Product not found: ${line.productId}`);

    const eligibility = evaluateClaimEligibility(input.claimDate, line.claimExpiresAt, line.lotSupplierWarrantyUntil);
    if (!eligibility.customerWarrantyValid && !input.managerOverrideExpired) throw new Error(eligibility.summary);

    const claimNumber = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'CLM');
    const totalCostMinor = product.purchaseCostMinor * BigInt(Math.max(1, Math.round(input.qty)));
    const warrantyStatusAtClaim = eligibility.customerWarrantyValid
      ? eligibility.supplierRmaRecoverable
        ? 'valid'
        : 'supplier_expired'
      : 'expired_override';

    const lockedSlices = await tx
      .select()
      .from(invoiceUnitSlices)
      .where(and(eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, invoice.id)))
      .for('update');

    let journalLinesToPost: JournalLineInput[] = [];
    let approvedAmountMinor = 0n;
    let sliceAdjustment: ReturnType<typeof applyClaimCreditToSlices> | null = null;

    if (input.resolution === 'direct_swap') {
      const { consumed } = await consumeInventoryTx(tx, {
        productId: product.id,
        warehouseId: defaults.mainWarehouseId,
        qty: input.qty,
        method: 'fifo',
        pinnedLotId: input.replacementLotId,
      });
      journalLinesToPost = [
        {
          accountCode: eligibility.supplierRmaRecoverable ? '230102' : '510301',
          description: `${claimNumber} swap ${product.name}`,
          debitBaseMinor: consumed.totalCostMinor, creditBaseMinor: 0n,
          businessUnitId: line.businessUnitId, productId: product.id,
        },
        {
          accountCode: '230101',
          description: `${claimNumber} replacement stock issued`,
          debitBaseMinor: 0n, creditBaseMinor: consumed.totalCostMinor,
          businessUnitId: line.businessUnitId, productId: product.id,
        },
      ];
    } else {
      approvedAmountMinor =
        input.approvedAmountMajor !== undefined
          ? toMinor(input.approvedAmountMajor)
          : line.unitPriceMinor * BigInt(Math.max(1, Math.round(input.qty)));

      const unitRows = await tx.select().from(businessUnits);
      const rankById = new Map(unitRows.map((unit) => [unit.id, unit.priorityRank]));

      sliceAdjustment = applyClaimCreditToSlices(
        lockedSlices.map((slice) => ({
          businessUnitId: slice.businessUnitId,
          priorityRank: rankById.get(slice.businessUnitId) ?? 100,
          originalAmountMinor: slice.originalAmountMinor,
          creditedAmountMinor: slice.creditedAmountMinor,
          paidAmountMinor: slice.paidAmountMinor,
          remainingAmountMinor: slice.remainingAmountMinor,
        })),
        line.businessUnitId,
        approvedAmountMinor,
        input.surplusMode
      );

      for (const updated of sliceAdjustment.updatedSlices) {
        const dbSlice = lockedSlices.find((row) => row.businessUnitId === updated.businessUnitId);
        if (!dbSlice) continue;
        await tx.update(invoiceUnitSlices).set({
          creditedAmountMinor: updated.creditedAmountMinor,
          paidAmountMinor: updated.paidAmountMinor,
          remainingAmountMinor: updated.remainingAmountMinor,
          updatedAt: new Date(),
        }).where(eq(invoiceUnitSlices.id, dbSlice.id));
      }

      const nextCredited = invoice.creditedMinor + approvedAmountMinor;
      const nextBalance = sliceAdjustment.updatedSlices.reduce((sum, slice) => sum + slice.remainingAmountMinor, 0n);
      const nextInvStatus = transitionInvoiceSettlement(invoice.status, {
        balanceDueMinor: nextBalance,
        paidMinor: invoice.paidMinor,
        creditedMinor: nextCredited,
      });
      const updatedInv = await tx.update(salesInvoices).set({
        creditedMinor: nextCredited,
        balanceDueMinor: nextBalance,
        status: nextInvStatus,
      }).where(and(eq(salesInvoices.id, invoice.id), eq(salesInvoices.status, invoice.status))).returning({ id: salesInvoices.id });
      if (updatedInv.length === 0) throw new StateConflictError(`Concurrent state change on ${invoice.invoiceNumber}`);

      journalLinesToPost = buildCreditClaimJournalLines({
        claimNumber, claimDate: input.claimDate, resolution: input.resolution,
        productId: product.id, productName: product.name, customerId: input.customerId,
        businessUnitId: line.businessUnitId, approvedAmountMinor, totalCostMinor,
        isSupplierRecoverable: eligibility.supplierRmaRecoverable, sliceAdjustment,
      });
    }

    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId, branchId, voucherType: 'CLM', voucherNo: claimNumber,
      entryDate: input.claimDate, reference: invoice.invoiceNumber,
      memo: `Claim ${claimNumber}: ${input.reason}`, lines: journalLinesToPost,
    });

    if (eligibility.supplierRmaRecoverable && input.resolution !== 'partial_allowance') {
      await tx.insert(stockLots).values({
        organizationId: input.organizationId, productId: product.id, warehouseId: quarantineWhId,
        supplierId: product.preferredSupplierId, lotCode: `QUAR-${claimNumber}`,
        receivedDate: input.claimDate, supplierWarrantyUntil: line.lotSupplierWarrantyUntil,
        sourceDocType: 'CLM', sourceDocId: journal.id,
        qtyReceivedBase: String(input.qty), qtyRemainingBase: String(input.qty),
      });
    }

    const needsSupplierRma = eligibility.supplierRmaRecoverable && input.resolution !== 'partial_allowance';
    const nextClaimStatus = transition(
      claimMachine,
      'logged',
      needsSupplierRma ? 'APPROVE' : 'SETTLE_RMA',
      { warrantyEligible: eligibility.customerWarrantyValid, managerOverride: input.managerOverrideExpired, hasRmaOutcome: true }
    ).to;

    const [claim] = await tx
      .insert(claims)
      .values({
        organizationId: input.organizationId, claimNumber, direction: 'customer_claim',
        customerId: input.customerId, supplierId: product.preferredSupplierId,
        sourceInvoiceId: invoice.id, sourceInvoiceLineId: line.id, businessUnitId: line.businessUnitId,
        productId: product.id, lotId: line.lotId, claimDate: input.claimDate, qtyBase: String(input.qty),
        resolution: input.resolution, surplusMode: input.surplusMode, approvedAmountMinor,
        claimStatus: nextClaimStatus,
        warrantyStatusAtClaim, journalEntryId: journal.id, reason: input.reason,
      })
      .returning();

    if (sliceAdjustment && sliceAdjustment.crossOffsets.length > 0) {
      await tx.insert(interUnitClearingEntries).values(
        sliceAdjustment.crossOffsets.map((offset) => ({
          organizationId: input.organizationId, entryDate: input.claimDate, reason: 'late_claim_cross_offset',
          fromUnitId: offset.fromBusinessUnitId, toUnitId: offset.toBusinessUnitId,
          amountMinor: offset.amountMinor, sourceEntityType: 'claim', sourceEntityId: claim!.id,
          journalEntryId: journal.id, notes: `${claimNumber} on ${invoice.invoiceNumber}`,
        }))
      );
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId, eventType: 'post', entityType: 'claim',
      entityId: claim!.id, diffJson: { claimNumber, resolution: input.resolution, approvedAmountMinor: approvedAmountMinor.toString() },
    });

    return { claim: claim!, eligibility, sliceAdjustment };
  });
}
