import { and, asc, eq } from 'drizzle-orm';
import {
  applyClaimCreditToSlices, deriveThreeWayOrderStatus, orderMachine, transition,
  transitionInvoiceSettlement, type OrderDocStatus,
} from '@tallymatic/accounting-core';
import {
  interUnitClearingEntries, invoiceUnitSlices, purchaseOrderLines, purchaseOrders,
  receiptUnitAllocations, supplierBills, type TallymaticTx,
} from '@tallymatic/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import type { PreparedBillLotLine } from './supplier-bill-helpers.js';

export async function reconcileLinkedPurchaseOrderTx(
  tx: TallymaticTx,
  params: { sourcePoId: string; supplierId: string; allowOverbilling: boolean; lines: PreparedBillLotLine[] }
): Promise<void> {
  if (params.lines.length === 0) {
    throw new DomainError('Purchase Order linkage requires at least one product line', 400, 'PO_REQUIRES_PRODUCT_LINES');
  }

  const [po] = await tx
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, params.sourcePoId), eq(purchaseOrders.supplierId, params.supplierId)))
    .for('update');

  if (!po) {
    throw new NotFoundError('Linked purchase order not found for supplier');
  }

  if (po.status !== 'approved' && po.status !== 'partially_fulfilled') {
    throw new DomainError(`Cannot link supplier bill to PO ${po.poNumber} in status ${po.status}`, 409, 'PO_NOT_BILLABLE');
  }

  const poLines = await tx
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, po.id))
    .orderBy(asc(purchaseOrderLines.id))
    .for('update');
  const poProdIds = new Set(poLines.map((pl) => pl.productId));
  const remainingBillQty = new Map<string, number>();

  for (const line of params.lines) {
    if (!poProdIds.has(line.productId) && !params.allowOverbilling) {
      throw new DomainError(`Product ${line.productId} is not on linked PO ${po.poNumber}`, 400, 'PO_UNORDERED_PRODUCT_REJECTED');
    }

    remainingBillQty.set(line.productId, (remainingBillQty.get(line.productId) ?? 0) + line.qty);
  }

  const lastIndexByProd = new Map<string, number>();

  poLines.forEach((pl, idx) => {
    lastIndexByProd.set(pl.productId, idx);
  });

  const updatedThreeWay = poLines.map((pl, idx) => {
    const qtyOrdered = Number(pl.qtyOrderedBase);
    const prevRec = Number(pl.qtyReceivedBase);
    const prevBilled = Number(pl.qtyBilledBase);
    const pendingToAllocate = remainingBillQty.get(pl.productId) ?? 0;
    const lineOpen = Math.max(0, qtyOrdered - prevBilled);
    const allocated = lastIndexByProd.get(pl.productId) === idx ? pendingToAllocate : Math.min(pendingToAllocate, lineOpen);

    remainingBillQty.set(pl.productId, Math.max(0, pendingToAllocate - allocated));

    return { id: pl.id, lineNo: idx + 1, qtyOrdered, qtyReceived: prevRec + allocated, qtyBilled: prevBilled + allocated };
  });

  let targetStatus: 'approved' | 'partially_fulfilled' | 'fulfilled';

  try {
    targetStatus = deriveThreeWayOrderStatus({ lines: updatedThreeWay, allowOverbilling: params.allowOverbilling });
  } catch (error) {
    throw new DomainError((error as Error).message, 400, 'PO_OVERBILLING_REJECTED');
  }

  const event = targetStatus === 'fulfilled' ? 'COMPLETE' : 'RECORD_PARTIAL';
  const nextPoStatus = transition(orderMachine, po.status as OrderDocStatus, event, { lines: updatedThreeWay, allowOverbilling: params.allowOverbilling }).to;

  for (const row of updatedThreeWay) {
    await tx.update(purchaseOrderLines)
      .set({ qtyReceivedBase: row.qtyReceived.toFixed(4), qtyBilledBase: row.qtyBilled.toFixed(4) })
      .where(eq(purchaseOrderLines.id, row.id));
  }

  await tx.update(purchaseOrders).set({ status: nextPoStatus }).where(eq(purchaseOrders.id, po.id));
}

export interface PlannedBillCredit {
  bill: typeof supplierBills.$inferSelect;
  slices: Array<typeof invoiceUnitSlices.$inferSelect>;
  applyMinor: bigint;
  unappliedMinor: bigint;
  adjusted: ReturnType<typeof applyClaimCreditToSlices>;
}

export async function planCreditAgainstSupplierBillTx(
  tx: TallymaticTx,
  params: { billId: string; supplierId: string; unitId: string; totalMinor: bigint; baseCurrency?: string }
): Promise<PlannedBillCredit> {
  const [bill] = await tx
    .select()
    .from(supplierBills)
    .where(and(eq(supplierBills.id, params.billId), eq(supplierBills.supplierId, params.supplierId)))
    .for('update');

  if (!bill || bill.docType !== 'VI') {
    throw new NotFoundError('Referenced supplier bill not found');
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
  tx: TallymaticTx,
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
