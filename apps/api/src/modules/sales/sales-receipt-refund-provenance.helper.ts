import { and, asc, eq, gt, lte, ne } from 'drizzle-orm';
import {
  auditLogs,
  interUnitClearingEntries,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  type TallymaticTx,
} from '@tallymatic/db';
import { DomainError } from '../../infra/errors.js';
import { resolveCreditNoteUnitBalanceTx } from '../tranches/credit-note-units.helper.js';
import { resolveEffectiveCreditConsumedTx } from '../tranches/credit-offset-credit.helper.js';
import { allocateWhtShares } from '../tranches/tranche-journal.js';

export interface RefundCreditAllocation {
  creditId: string;
  businessUnitId: string;
  amountMinor: bigint;
}

export interface ConsumedRefundProvenance {
  unassignedDebitMinor: bigint;
  unitDebitMap: Map<string, bigint>;
  creditAllocations: RefundCreditAllocation[];
}

export async function consumeRefundProvenanceTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    customerId: string;
    targetReceipt: typeof salesReceipts.$inferSelect;
    refundDate: string;
    refundMinor: bigint;
    voucherNo: string;
    actorId?: string;
  }
): Promise<ConsumedRefundProvenance> {
  const { organizationId, customerId, targetReceipt, refundDate, refundMinor, voucherNo, actorId } = params;
  const consumedFromRcp = targetReceipt.unallocatedMinor > refundMinor ? refundMinor : targetReceipt.unallocatedMinor;

  if (consumedFromRcp > 0n) {
    await tx
      .update(salesReceipts)
      .set({ unallocatedMinor: targetReceipt.unallocatedMinor - consumedFromRcp })
      .where(eq(salesReceipts.id, targetReceipt.id));
  }

  let remainingRefund = refundMinor - consumedFromRcp;
  let unassignedDebitMinor = consumedFromRcp;
  const unitDebitMap = new Map<string, bigint>();
  const creditAllocations: RefundCreditAllocation[] = [];

  /* Atomically consume other unallocated customer advance receipts before credits */
  if (remainingRefund > 0n) {
    const otherAdvances = await tx
      .select()
      .from(salesReceipts)
      .where(
        and(
          eq(salesReceipts.organizationId, organizationId),
          eq(salesReceipts.customerId, customerId),
          ne(salesReceipts.id, targetReceipt.id),
          ne(salesReceipts.status, 'voided'),
          gt(salesReceipts.unallocatedMinor, 0n),
          lte(salesReceipts.receiptDate, refundDate)
        )
      )
      .orderBy(asc(salesReceipts.receiptDate), asc(salesReceipts.id))
      .for('update');

    for (const adv of otherAdvances) {
      if (remainingRefund <= 0n) {
        break;
      }

      const take = adv.unallocatedMinor < remainingRefund ? adv.unallocatedMinor : remainingRefund;

      await tx
        .update(salesReceipts)
        .set({ unallocatedMinor: adv.unallocatedMinor - take })
        .where(eq(salesReceipts.id, adv.id));
      await tx.insert(auditLogs).values({
        organizationId,
        actorId,
        eventType: 'refund_consume',
        entityType: 'sales_receipt',
        entityId: adv.id,
        diffJson: { refundedVia: voucherNo, consumedMinor: take.toString() },
      });
      unassignedDebitMinor += take;
      remainingRefund -= take;
    }
  }

  /* Consume remaining refund from open customer Sales Credit Notes */
  if (remainingRefund > 0n) {
    const openCredits = await tx
      .select()
      .from(salesInvoices)
      .where(
        and(
          eq(salesInvoices.organizationId, organizationId),
          eq(salesInvoices.customerId, customerId),
          eq(salesInvoices.docType, 'SC'),
          ne(salesInvoices.status, 'voided'),
          lte(salesInvoices.invoiceDate, refundDate)
        )
      )
      .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.id))
      .for('update');

    for (const sc of openCredits) {
      if (remainingRefund <= 0n) {
        break;
      }

      const consumed = await resolveEffectiveCreditConsumedTx(tx, organizationId, sc);
      const avail = sc.totalMinor > consumed ? sc.totalMinor - consumed : 0n;

      if (avail <= 0n) {
        continue;
      }

      const take = avail < remainingRefund ? avail : remainingRefund;
      const perUnit = await resolveCreditNoteUnitBalanceTx(tx, organizationId, sc);
      const entries = [...perUnit.entries()].filter(([, amt]) => amt > 0n);
      const unitSum = entries.reduce((s, [, a]) => s + a, 0n);
      const fromUnits = unitSum < take ? unitSum : take;
      const sourceUnitDebits: Record<string, string> = {};

      if (entries.length > 0 && fromUnits > 0n) {
        const splits = allocateWhtShares(
          entries.map(([, amt]) => amt),
          fromUnits
        );

        entries.forEach(([unitId], idx) => {
          const share = splits[idx] ?? 0n;

          if (share > 0n) {
            sourceUnitDebits[unitId] = share.toString();
            unitDebitMap.set(unitId, (unitDebitMap.get(unitId) ?? 0n) + share);
            creditAllocations.push({ creditId: sc.id, businessUnitId: unitId, amountMinor: share });
          }
        });
      }

      unassignedDebitMinor += take - fromUnits;

      await tx.update(salesInvoices).set({ creditedMinor: consumed + take }).where(eq(salesInvoices.id, sc.id));
      await tx.insert(auditLogs).values({
        organizationId,
        actorId,
        eventType: 'refund',
        entityType: 'sales_credit',
        entityId: sc.id,
        diffJson: { voucherNo, amountMinor: take.toString(), sourceUnitDebits },
      });
      remainingRefund -= take;
    }
  }

  if (remainingRefund > 0n) {
    throw new DomainError(
      'Refund exceeds identifiable unallocated advances and open credit notes',
      400,
      'UNCOVERED_REFUND_PROVENANCE'
    );
  }

  return { unassignedDebitMinor, unitDebitMap, creditAllocations };
}

export async function persistRefundLinksTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    refundDate: string;
    voucherNo: string;
    receiptId: string;
    receiptVoucherNo: string;
    journalId: string;
    bankAccountId: string;
    unitClearings: Array<{ unitId: string; amountMinor: bigint }>;
    creditAllocations: RefundCreditAllocation[];
  }
): Promise<void> {
  for (const clr of params.unitClearings) {
    await tx.insert(interUnitClearingEntries).values({
      organizationId: params.organizationId,
      entryDate: params.refundDate,
      reason: 'receipt_refund_clearing',
      fromUnitId: clr.unitId,
      toUnitId: null,
      amountMinor: clr.amountMinor,
      sourceEntityType: 'sales_receipt_refund',
      sourceEntityId: params.receiptId,
      journalEntryId: params.journalId,
      notes: `${params.voucherNo} (${params.receiptVoucherNo})`,
    });
  }

  for (const alloc of params.creditAllocations) {
    await tx.insert(receiptUnitAllocations).values({
      organizationId: params.organizationId,
      settlementType: 'RSR_SC',
      settlementId: params.journalId,
      documentId: alloc.creditId,
      businessUnitId: alloc.businessUnitId,
      allocationMode: 'pro_rata',
      allocatedAmountMinor: alloc.amountMinor,
      cashAmountMinor: alloc.amountMinor,
      cashAccountId: params.bankAccountId,
    });
  }
}
