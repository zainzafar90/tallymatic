import { and, eq, inArray } from 'drizzle-orm';
import { allocateTranche, transitionInvoiceSettlement } from '@tallymatic/accounting-core';
import {
  auditLogs,
  invoiceUnitSlices,
  salesInvoices,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, toMinor } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';

export async function offsetSalesCreditNote(
  db: TallymaticDb,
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
      scope: `POST:/api/sales/credits/${params.creditId}/offset`,
      idempotencyKey: params.idempotencyKey,
      requestPayload: {
        creditId: params.creditId,
        targetInvoiceId: params.targetInvoiceId,
        offsetDate: params.offsetDate,
        amountMajor: params.amountMajor ?? null,
      },
      statusCode: 201,
      execute: async () => {
        const [creditDoc] = await tx
          .select()
          .from(salesInvoices)
          .where(and(eq(salesInvoices.id, params.creditId), eq(salesInvoices.organizationId, params.organizationId)))
          .for('update');

        if (!creditDoc || creditDoc.docType !== 'SC' || creditDoc.status === 'voided') {
          throw new NotFoundError('Active sales credit note not found');
        }

        const remainingCredit = creditDoc.totalMinor - creditDoc.creditedMinor;

        if (remainingCredit <= 0n) {
          throw new DomainError('Credit note is already fully applied', 400, 'NO_REMAINING_CREDIT');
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
          .set({ creditedMinor: creditDoc.creditedMinor + alloc.appliedMinor })
          .where(eq(salesInvoices.id, creditDoc.id));
        await tx.insert(auditLogs).values({
          organizationId: params.organizationId,
          actorId: params.actorId,
          eventType: 'update',
          entityType: 'sales_credit',
          entityId: creditDoc.id,
          diffJson: {
            creditNumber: creditDoc.invoiceNumber,
            targetInvoice: target.invoiceNumber,
            appliedMinor: alloc.appliedMinor.toString(),
          },
        });

        return {
          creditId: creditDoc.id,
          targetInvoiceId: target.id,
          appliedAmount: minorToNumber(alloc.appliedMinor),
          invoiceBalanceDue: minorToNumber(nextBalance),
          remainingCredit: minorToNumber(remainingCredit - alloc.appliedMinor),
        };
      },
    });

    return { offset: result, replayed };
  });
}
