import { and, eq, inArray } from 'drizzle-orm';
import { allocateTranche, transitionInvoiceSettlement } from '@tezaccount/accounting-core';
import {
  auditLogs,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, toMinor } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import {
  resolveAuthoritativeNonReceiptCreditTx,
  resolveEffectiveCreditConsumedTx,
} from './credit-offset-credit.helper.js';
import {
  buildCreditOffsetJournalLinesTx,
  persistCreditOffsetLinksTx,
} from './credit-offset-gl.helper.js';

export async function offsetSalesCreditNote(
  db: TezAccountDb,
  params: {
    organizationId: string;
    creditId: string;
    targetInvoiceId: string;
    offsetDate: string;
    amountMajor?: string | number;
    actorId?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'sales_credit_offset',
      idempotencyKey: params.idempotencyKey,
      requestPayload: {
        creditId: params.creditId,
        targetInvoiceId: params.targetInvoiceId,
        offsetDate: params.offsetDate,
        amountMajor: params.amountMajor ?? null,
      },
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
        const [creditMeta] = await tx.select({ customerId: salesInvoices.customerId }).from(salesInvoices)
          .where(and(eq(salesInvoices.id, params.creditId), eq(salesInvoices.organizationId, params.organizationId))).limit(1);

        if (!creditMeta) {
          throw new NotFoundError('Active sales credit note not found');
        }

        /* Lock customer BEFORE locking credit note to prevent refund/offset deadlocks */
        await tx.select({ id: customers.id }).from(customers)
          .where(and(eq(customers.id, creditMeta.customerId), eq(customers.organizationId, params.organizationId))).for('no key update');
        const [creditDoc] = await tx.select().from(salesInvoices)
          .where(and(eq(salesInvoices.id, params.creditId), eq(salesInvoices.organizationId, params.organizationId))).for('update');

        if (!creditDoc || creditDoc.docType !== 'SC' || creditDoc.status === 'voided') {
          throw new NotFoundError('Active sales credit note not found');
        }

        if (params.offsetDate < creditDoc.invoiceDate) {
          throw new DomainError('Offset date cannot precede credit note date', 400, 'INVALID_OFFSET_DATE');
        }

        const [effectiveConsumed, ledgerAvailable] = await Promise.all([
          resolveEffectiveCreditConsumedTx(tx, params.organizationId, creditDoc),
          resolveAuthoritativeNonReceiptCreditTx(tx, params.organizationId, creditDoc.customerId),
        ]);
        const docRemaining = creditDoc.totalMinor > effectiveConsumed ? creditDoc.totalMinor - effectiveConsumed : 0n;
        const remainingCredit = docRemaining < ledgerAvailable ? docRemaining : ledgerAvailable;

        if (remainingCredit <= 0n) {
          throw new DomainError('Credit note is already fully applied or refunded', 400, 'NO_REMAINING_CREDIT');
        }

        const [target] = await tx
          .select()
          .from(salesInvoices)
          .where(
            and(
              eq(salesInvoices.id, params.targetInvoiceId),
              eq(salesInvoices.organizationId, params.organizationId),
              eq(salesInvoices.customerId, creditDoc.customerId),
              eq(salesInvoices.docType, 'SI'),
              inArray(salesInvoices.status, ['approved', 'partially_paid'])
            )
          )
          .for('update');

        if (!target || target.balanceDueMinor <= 0n) {
          throw new NotFoundError('Open customer invoice not found for credit offset');
        }

        const maxAllowed = remainingCredit < target.balanceDueMinor ? remainingCredit : target.balanceDueMinor;
        const applyMinor = params.amountMajor !== undefined ? toMinor(params.amountMajor) : maxAllowed;

        if (applyMinor <= 0n || applyMinor > maxAllowed) {
          throw new DomainError('Offset amount exceeds available credit or invoice balance', 400, 'INVALID_OFFSET_AMOUNT');
        }

        const slices = await tx
          .select()
          .from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, target.id)))
          .for('update');
        const alloc = allocateTranche(
          slices.map((s) => ({
            businessUnitId: s.businessUnitId,
            priorityRank: 100,
            originalAmountMinor: s.originalAmountMinor,
            creditedAmountMinor: s.creditedAmountMinor,
            paidAmountMinor: s.paidAmountMinor,
            remainingAmountMinor: s.remainingAmountMinor,
          })),
          applyMinor,
          'pro_rata'
        );
        const { glLines, crossClearings, sourceUnitDebits } = await buildCreditOffsetJournalLinesTx(tx, {
          organizationId: params.organizationId,
          creditDoc,
          targetInvoiceNumber: target.invoiceNumber,
          appliedMinor: alloc.appliedMinor,
          targetAllocations: alloc.allocations,
        });
        const branchId = creditDoc.branchId ?? defaults.branchId;
        const jvNo = await nextDocumentNumberTx(tx, params.organizationId, branchId, 'JN', params.offsetDate);
        const journal = await postJournalInTx(tx, {
          organizationId: params.organizationId,
          branchId,
          actorId: params.actorId,
          voucherType: 'JN',
          voucherNo: jvNo,
          entryDate: params.offsetDate,
          reference: creditDoc.invoiceNumber,
          memo: `Offset credit ${creditDoc.invoiceNumber} against ${target.invoiceNumber}`,
          sourceEntityType: 'sales_credit_offset',
          sourceEntityId: creditDoc.id,
          lines: glLines,
        });

        for (const upd of alloc.updatedSlices) {
          const sl = slices.find((s) => s.businessUnitId === upd.businessUnitId);

          if (sl) {
            const delta = sl.remainingAmountMinor - upd.remainingAmountMinor;

            await tx
              .update(invoiceUnitSlices)
              .set({
                creditedAmountMinor: sl.creditedAmountMinor + delta,
                remainingAmountMinor: upd.remainingAmountMinor,
                updatedAt: new Date(),
              })
              .where(eq(invoiceUnitSlices.id, sl.id));
          }
        }

        await assertSettlementAvailableTx(tx, 'SI', [target.id], params.offsetDate);
        await persistCreditOffsetLinksTx(tx, {
          organizationId: params.organizationId,
          offsetDate: params.offsetDate,
          creditId: creditDoc.id,
          creditNumber: creditDoc.invoiceNumber,
          targetInvoiceId: target.id,
          targetInvoiceNumber: target.invoiceNumber,
          journalId: journal.id,
          targetAllocations: alloc.allocations,
          crossClearings,
        });

        const nextBalance = target.balanceDueMinor - alloc.appliedMinor;
        const nextCredited = target.creditedMinor + alloc.appliedMinor;
        const nextStatus = transitionInvoiceSettlement(target.status, {
          balanceDueMinor: nextBalance,
          paidMinor: target.paidMinor,
          creditedMinor: nextCredited,
        });

        await tx
          .update(salesInvoices)
          .set({ creditedMinor: nextCredited, balanceDueMinor: nextBalance, status: nextStatus })
          .where(eq(salesInvoices.id, target.id));
        await tx
          .update(salesInvoices)
          .set({ creditedMinor: effectiveConsumed + alloc.appliedMinor })
          .where(eq(salesInvoices.id, creditDoc.id));
        await tx.insert(auditLogs).values({
          organizationId: params.organizationId,
          actorId: params.actorId,
          eventType: 'update',
          entityType: 'sales_credit',
          entityId: creditDoc.id,
          diffJson: { creditNumber: creditDoc.invoiceNumber, targetInvoice: target.invoiceNumber, journalNo: jvNo, appliedMinor: alloc.appliedMinor.toString(), sourceUnitDebits },
        });

        return {
          creditId: creditDoc.id,
          targetInvoiceId: target.id,
          journalNo: jvNo,
          appliedAmount: minorToNumber(alloc.appliedMinor),
          invoiceBalanceDue: minorToNumber(nextBalance),
          remainingCredit: minorToNumber(remainingCredit - alloc.appliedMinor),
        };
      },
    });

    return { offset: result, replayed };
  });
}
