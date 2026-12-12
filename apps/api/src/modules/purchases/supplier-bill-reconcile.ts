import { and, asc, eq } from 'drizzle-orm';
import {
  applyClaimCreditToSlices,
  transitionInvoiceSettlement,
} from '@tezaccount/accounting-core';
import {
  interUnitClearingEntries, invoiceUnitSlices,
  receiptUnitAllocations, supplierBills, type TezAccountTx,
} from '@tezaccount/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';

export interface PlannedBillCredit {
  bill: typeof supplierBills.$inferSelect;
  slices: Array<typeof invoiceUnitSlices.$inferSelect>;
  applyMinor: bigint;
  unappliedMinor: bigint;
  adjusted: ReturnType<typeof applyClaimCreditToSlices>;
}

export async function planCreditAgainstSupplierBillTx(
  tx: TezAccountTx,
  params: { billId: string; supplierId: string; unitId: string; totalMinor: bigint; creditDate: string; baseCurrency?: string }
): Promise<PlannedBillCredit> {
  const [bill] = await tx
    .select()
    .from(supplierBills)
    .where(and(eq(supplierBills.id, params.billId), eq(supplierBills.supplierId, params.supplierId)))
    .for('update');

  if (!bill || bill.docType !== 'VI') {
    throw new NotFoundError('Referenced supplier bill not found');
  }

  if (params.creditDate < bill.billDate) {
    throw new DomainError('Supplier Credit cannot precede its Supplier Bill', 400, 'CREDIT_BEFORE_BILL');
  }

  const baseCcy = (params.baseCurrency ?? 'PKR').toUpperCase();

  if (bill.currencyCode.toUpperCase() !== baseCcy) {
    throw new DomainError(
      `Direct stock return credits against ${bill.currencyCode} supplier bills are unsupported; void the unpaid bill or post a manual adjustment`,
      400,
      'FOREIGN_BILL_CREDIT_UNSUPPORTED'
    );
  }

  if (bill.balanceDueMinor <= 0n) {
    throw new StateConflictError(`Supplier bill ${bill.billNumber} has no open balance to credit`);
  }

  const slices = await tx
    .select()
    .from(invoiceUnitSlices)
    .where(and(eq(invoiceUnitSlices.documentType, 'VI'), eq(invoiceUnitSlices.documentId, bill.id)))
    .orderBy(asc(invoiceUnitSlices.id))
    .for('update');
  const applyMinor = params.totalMinor <= bill.balanceDueMinor ? params.totalMinor : bill.balanceDueMinor;
  const adjusted = applyClaimCreditToSlices(
    slices.map((s) => ({
      businessUnitId: s.businessUnitId,
      priorityRank: 100,
      originalAmountMinor: s.originalAmountMinor,
      creditedAmountMinor: s.creditedAmountMinor,
      paidAmountMinor: s.paidAmountMinor,
      remainingAmountMinor: s.remainingAmountMinor,
    })),
    params.unitId,
    applyMinor,
    'cross_offset_with_clearing'
  );

  return {
    bill,
    slices,
    applyMinor,
    unappliedMinor: params.totalMinor - applyMinor + adjusted.customerCreditLeftoverMinor,
    adjusted,
  };
}

export async function persistSupplierBillCreditTx(
  tx: TezAccountTx,
  plan: PlannedBillCredit,
  meta: { organizationId: string; creditDate: string; creditId: string; voucherNo: string; journalId: string; unitId: string }
): Promise<void> {
  for (const sl of plan.adjusted.updatedSlices) {
    const target = plan.slices.find((row) => row.businessUnitId === sl.businessUnitId);

    if (target) {
      const reducedMinor = target.remainingAmountMinor - sl.remainingAmountMinor;

      await tx.update(invoiceUnitSlices).set({
        creditedAmountMinor: sl.creditedAmountMinor,
        paidAmountMinor: sl.paidAmountMinor,
        remainingAmountMinor: sl.remainingAmountMinor,
        creditedTxnMinor: sl.creditedAmountMinor,
        paidTxnMinor: sl.paidAmountMinor,
        remainingTxnMinor: sl.remainingAmountMinor,
        updatedAt: new Date(),
      }).where(eq(invoiceUnitSlices.id, target.id));

      if (reducedMinor > 0n) {
        await tx.insert(receiptUnitAllocations).values({
          organizationId: meta.organizationId,
          settlementType: 'VC',
          settlementId: meta.creditId,
          documentId: plan.bill.id,
          businessUnitId: target.businessUnitId,
          allocationMode: 'pro_rata',
          allocatedTxnMinor: reducedMinor,
          allocatedAmountMinor: reducedMinor,
        });
      }
    }
  }

  await assertSettlementAvailableTx(tx, 'VI', [plan.bill.id], meta.creditDate);

  const appliedEffective = plan.applyMinor - plan.adjusted.customerCreditLeftoverMinor;
  const nextBal = plan.bill.balanceDueMinor - appliedEffective;
  const nextStatus = transitionInvoiceSettlement(plan.bill.status, {
    balanceDueMinor: nextBal,
    paidMinor: plan.bill.paidMinor,
    creditedMinor: appliedEffective,
  });

  await tx
    .update(supplierBills)
    .set({ balanceDueMinor: nextBal, balanceDueTxnMinor: nextBal, status: nextStatus })
    .where(eq(supplierBills.id, plan.bill.id));

  for (const co of plan.adjusted.crossOffsets) {
    await tx.insert(interUnitClearingEntries).values({
      organizationId: meta.organizationId,
      entryDate: meta.creditDate,
      reason: 'supplier_credit_cross_offset',
      fromUnitId: co.toBusinessUnitId,
      toUnitId: meta.unitId,
      amountMinor: co.amountMinor,
      sourceEntityType: 'supplier_credit',
      sourceEntityId: meta.creditId,
      journalEntryId: meta.journalId,
      notes: `${meta.voucherNo} offset on ${plan.bill.billNumber}`,
    });
  }
}
