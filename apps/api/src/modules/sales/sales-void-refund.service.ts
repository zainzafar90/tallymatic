import { and, asc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { quotationMachine, transition, type QuotationDocStatus } from '@tezaccount/accounting-core';
import {
  auditLogs, claims, commissionPayouts, customers, fiscalOutboxEvents, fulfillmentNotes,
  invoiceUnitSlices, salesInvoiceLines, salesInvoices, salesOrderLines, salesOrders,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { toMinor, type VoidDocumentInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { isApprovedQuotationTx } from '../governance/document-review.js';
import { lockShipmentsTx, orderPortion } from './sales-order-quantities.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertSettlementsReversedTx } from '../ledger/settlement-availability.js';
import { reverseSubledgerJournalTx } from '../ledger/subledger-reversal.helper.js';
import { restoreFifoConsumptionsTx } from '../ledger/subledger-void-clearing.helper.js';
export { voidSalesReceipt } from './sales-receipt-void.service.js';

export async function voidSalesInvoice(
  db: TezAccountDb,
  input: VoidDocumentInput & { organizationId: string; invoiceId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const voidDate = input.voidDate ?? todayIsoDate();
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId, scope: 'void_sales_invoice', idempotencyKey: input.idempotencyKey,
      requestPayload: { invoiceId: input.invoiceId, voidDate, reason: input.reason }, statusCode: 200,
      execute: async () => {
        const [invMeta] = await tx.select({ customerId: salesInvoices.customerId, sourceOrderId: salesInvoices.sourceOrderId }).from(salesInvoices).where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.organizationId, input.organizationId))).limit(1);

        if (!invMeta) {
          throw new NotFoundError('Sales invoice not found');
        }

        const [source] = invMeta.sourceOrderId ? await tx.select().from(salesOrders)
          .where(and(eq(salesOrders.organizationId, input.organizationId), eq(salesOrders.id, invMeta.sourceOrderId))).for('update') : [];

        await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.id, invMeta.customerId), eq(customers.organizationId, input.organizationId))).for('no key update');
        const [inv] = await tx.select().from(salesInvoices).where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.organizationId, input.organizationId))).for('update');

        if (!inv) {
          throw new NotFoundError('Sales invoice not found');
        }

        if (inv.docType !== 'SI') {
          throw new DomainError('Only Sales Invoices (SI) can be voided via this endpoint', 400, 'INVALID_DOC_TYPE');
        }

        if (inv.status === 'voided') {
          throw new StateConflictError(`Invoice ${inv.invoiceNumber} is already voided`);
        }

        if (inv.fiscalStatus === 'submitted') {
          throw new StateConflictError('Fiscalized FBR invoices cannot be voided; issue a Sales Credit Note (SC)', 'INVOICE_FISCALIZED');
        }

        if (inv.paidMinor > 0n || inv.creditedMinor > 0n) {
          throw new DomainError('Void linked receipts or credit notes before voiding this invoice', 400, 'INVOICE_HAS_SETTLEMENTS');
        }

        await assertSettlementsReversedTx(tx, 'SI', inv.id, voidDate);

        const invLines = await tx.select({ creditedQtyBase: salesInvoiceLines.creditedQtyBase }).from(salesInvoiceLines)
          .where(and(eq(salesInvoiceLines.organizationId, input.organizationId), eq(salesInvoiceLines.invoiceId, inv.id)));

        if (invLines.some((l) => Number(l.creditedQtyBase) > 0)) {
          throw new DomainError('Invoice has posted Sales Credit Note (SC) returns and cannot be voided', 400, 'INVOICE_HAS_SETTLEMENTS');
        }

        const [linkedClaim] = await tx.select({ id: claims.id }).from(claims)
          .where(and(eq(claims.organizationId, input.organizationId), eq(claims.sourceInvoiceId, inv.id), ne(claims.claimStatus, 'rejected'))).limit(1);

        if (linkedClaim) {
          throw new DomainError('Cannot void an invoice with active warranty claims', 400, 'INVOICE_HAS_CLAIMS');
        }

        if (inv.salespersonId) {
          const [comm] = await tx.select({ id: commissionPayouts.id }).from(commissionPayouts)
            .where(and(eq(commissionPayouts.organizationId, input.organizationId), eq(commissionPayouts.employeeId, inv.salespersonId), lte(commissionPayouts.periodStart, inv.invoiceDate), gte(commissionPayouts.periodEnd, inv.invoiceDate)))
            .limit(1);

          if (comm) {
            throw new StateConflictError('Sales commission is already accrued for this period; issue a Credit Note instead', 'COMMISSION_ALREADY_ACCRUED');
          }
        }

        await restoreFifoConsumptionsTx(tx, input.organizationId, 'SI', inv.id);

        const rev = await reverseSubledgerJournalTx(tx, { organizationId: input.organizationId, journalEntryId: inv.journalEntryId, reversalDate: voidDate, reason: input.reason, actorId: input.actorId });

        await tx.update(fiscalOutboxEvents).set({ status: 'cancelled' })
          .where(and(eq(fiscalOutboxEvents.organizationId, input.organizationId), eq(fiscalOutboxEvents.invoiceId, inv.id), eq(fiscalOutboxEvents.status, 'queued')));

        if (inv.sourceOrderId) {
          if (!source || source.id !== inv.sourceOrderId) {
            throw new StateConflictError('The source order changed while voiding.');
          }

          const matching = and(eq(salesOrderLines.organizationId, input.organizationId), eq(salesOrderLines.orderId, source.id));

          if (source.docType === 'SQ') {
            const reviewed = await isApprovedQuotationTx(tx, input.organizationId, source.id);
            const event = reviewed ? 'ACCEPTED_INVOICE_VOIDED' : 'INVOICE_VOIDED';
            const nextStatus = transition(quotationMachine, source.status as QuotationDocStatus, event, {}).to;

            await tx.update(salesOrderLines).set({ qtyInvoiced: '0', qtyDispatched: '0' }).where(matching);
            await tx.update(salesOrders).set({ status: nextStatus, version: source.version + 1, updatedAt: new Date() })
              .where(and(eq(salesOrders.organizationId, input.organizationId), eq(salesOrders.id, source.id)));
          } else {
            const lines = await tx.select().from(salesOrderLines).where(matching).orderBy(asc(salesOrderLines.lineNo)).for('update');
            const { notes, quantities } = await lockShipmentsTx(tx, source, lines);
            const linked = notes.filter(note => note.linkedInvoiceId === inv.id);
            const units = notes.length ? quantities(linked) : new Map(lines.map(line => [line.id, toMinor(line.qtyOrdered, 4)]));
            const { save } = orderPortion(source, lines, 'voidInvoice', units);

            if (linked.length) {
              await tx.update(fulfillmentNotes).set({ status: 'cancelled', dispatchVoidedOn: voidDate })
                .where(and(eq(fulfillmentNotes.organizationId, input.organizationId),
                  inArray(fulfillmentNotes.id, linked.map(note => note.id))));
            }

            for (const note of linked) {
              await restoreFifoConsumptionsTx(tx, input.organizationId, 'GDN', note.id);
            }

            await save(tx);
          }
        }

        await tx.update(invoiceUnitSlices).set({ remainingAmountMinor: 0n, updatedAt: new Date() })
          .where(and(eq(invoiceUnitSlices.organizationId, input.organizationId), eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, inv.id)));
        await tx.update(salesInvoices).set({ status: 'voided', balanceDueMinor: 0n, commissionMinor: 0n, voidedByJournalId: rev?.id ?? null })
          .where(and(eq(salesInvoices.id, inv.id), eq(salesInvoices.organizationId, input.organizationId)));
        await tx.insert(auditLogs).values({ organizationId: input.organizationId, actorId: input.actorId, eventType: 'void', entityType: 'sales_invoice', entityId: inv.id, diffJson: { invoiceNumber: inv.invoiceNumber, reversalVoucherNo: rev?.voucherNo, reason: input.reason } });

        return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, reversalVoucherNo: rev?.voucherNo ?? null };
      },
    });

    return { ...result, replayed };
  });
}
