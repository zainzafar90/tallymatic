import { and, asc, eq } from 'drizzle-orm';
import { quotationMachine, transition, type QuotationDocStatus } from '@tezaccount/accounting-core';
import {
  auditLogs, customers, salesInvoices, salesOrderLines, salesOrders,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, type ApproveQuotationInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertBaseCurrencySalesDocTx, type InvoicePriceActor } from './invoice-guard.helper.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';

export async function approveQuotationToInvoice(
  db: TezAccountDb,
  params: ApproveQuotationInput & InvoicePriceActor & { organizationId: string; quoteId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const invoiceDate = params.invoiceDate ?? todayIsoDate();
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/quotes/approve',
      idempotencyKey: params.idempotencyKey,
      requestPayload: {
        quoteId: params.quoteId,
        expectedVersion: params.expectedVersion ?? null,
        invoiceDate,
        dueDate: params.dueDate ?? null,
        inlineReceipt: params.inlineReceipt ?? null,
      },
      statusCode: 201,
      execute: async () => {
        if (params.dueDate && params.dueDate < invoiceDate) {
          throw new DomainError('Invoice due date cannot precede the Invoice date', 400, 'INVALID_DUE_DATE');
        }

        const [quoteMeta] = await tx
          .select({ customerId: salesOrders.customerId })
          .from(salesOrders)
          .where(and(eq(salesOrders.organizationId, params.organizationId), eq(salesOrders.id, params.quoteId), eq(salesOrders.docType, 'SQ')))
          .limit(1);

        if (!quoteMeta) {
          throw new NotFoundError(`Sales quotation not found: ${params.quoteId}`);
        }

        /* Lock customer -> quotation to match voidSalesInvoice locking order and prevent deadlocks */
        const [lockedCust] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.organizationId, params.organizationId), eq(customers.id, quoteMeta.customerId)))
          .for('no key update');

        if (!lockedCust) {
          throw new NotFoundError('Customer not found');
        }

        const [quote] = await tx
          .select()
          .from(salesOrders)
          .where(and(eq(salesOrders.organizationId, params.organizationId), eq(salesOrders.id, params.quoteId), eq(salesOrders.docType, 'SQ')))
          .for('update');

        if (!quote) {
          throw new NotFoundError(`Sales quotation not found: ${params.quoteId}`);
        }

        if (params.expectedVersion !== undefined && quote.version !== params.expectedVersion) {
          throw new StateConflictError('Quotation changed before approval; reload and retry', 'STALE_VERSION');
        }

        if (invoiceDate < quote.docDate) {
          throw new StateConflictError('Invoice date cannot precede the Quotation', 'INVALID_ORDER_INVOICE_DATE');
        }

        await assertBaseCurrencySalesDocTx(tx, params.organizationId, quote.currencyCode);

        const qLines = await tx
          .select()
          .from(salesOrderLines)
          .where(and(eq(salesOrderLines.organizationId, params.organizationId), eq(salesOrderLines.orderId, quote.id)))
          .orderBy(asc(salesOrderLines.lineNo));

        if (qLines.length === 0) {
          throw new DomainError('Quotation has no line items to approve', 400, 'EMPTY_QUOTE');
        }

        const nextStatus = transition(quotationMachine, quote.status as QuotationDocStatus, 'APPROVE', { lineCount: qLines.length }).to;

        const { invoice } = await createCombinedInvoiceInTx(tx, {
          customerId: quote.customerId,
          branchId: quote.branchId ?? undefined,
          invoiceDate,
          dueDate: params.dueDate ?? (quote.dueDate && quote.dueDate >= invoiceDate ? quote.dueDate : undefined),
          reference: quote.reference ?? undefined,
          notes: quote.notes ?? undefined,
          salespersonId: quote.salespersonId ?? undefined,
          overrideCreditLimit: params.overrideCreditLimit,
          inlineReceipt: params.inlineReceipt,
          organizationId: params.organizationId,
          actorId: params.actorId, isOrgAdmin: params.isOrgAdmin, permissions: params.permissions,
          lines: qLines.map((l) => ({
            productId: l.productId,
            businessUnitId: l.businessUnitId,
            qty: Number(l.qtyOrdered),
            unitPriceMinor: l.unitPriceMinor.toString(),
            discountPct: l.discountBps / 100,
            taxRatePct: l.taxBps / 100,
          })),
        });

        const [updatedInvoice] = await tx
          .update(salesInvoices)
          .set({ sourceOrderId: quote.id })
          .where(and(eq(salesInvoices.organizationId, params.organizationId), eq(salesInvoices.id, invoice.id)))
          .returning();

        const nextVersion = quote.version + 1;

        await tx
          .update(salesOrders)
          .set({ status: nextStatus, version: nextVersion, updatedAt: new Date() })
          .where(and(eq(salesOrders.organizationId, params.organizationId), eq(salesOrders.id, quote.id)));

        for (const line of qLines) {
          await tx
            .update(salesOrderLines)
            .set({ qtyInvoiced: line.qtyOrdered })
            .where(and(eq(salesOrderLines.organizationId, params.organizationId), eq(salesOrderLines.id, line.id)));
        }

        await tx.insert(auditLogs).values({
          organizationId: params.organizationId,
          actorId: params.actorId,
          eventType: 'approve',
          entityType: 'sales_quotation',
          entityId: quote.id,
          diffJson: {
            quoteNumber: quote.docNumber,
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            version: nextVersion,
          },
        });

        return {
          quote: { id: quote.id, docNumber: quote.docNumber, status: nextStatus, version: nextVersion },
          invoice: {
            id: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            total: minorToNumber(updatedInvoice?.totalMinor ?? invoice.totalMinor),
            balanceDue: minorToNumber(updatedInvoice?.balanceDueMinor ?? invoice.balanceDueMinor),
            status: updatedInvoice?.status ?? invoice.status,
          },
        };
      },
    });

    return { ...result, replayed };
  });
}
