import { and, eq } from 'drizzle-orm';
import {
  customers,
  fiscalOutboxEvents,
  organizations,
  salesInvoices,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { EnqueueFiscalOutboxInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export async function enqueueFiscalInvoiceOutbox(
  db: TezAccountDb,
  input: EnqueueFiscalOutboxInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [[org], [invoice]] = await Promise.all([
      tx.select().from(organizations).where(eq(organizations.id, input.organizationId)).limit(1),
      tx
        .select()
        .from(salesInvoices)
        .where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.organizationId, input.organizationId)))
        .limit(1),
    ]);

    if (!org || !invoice) {
      throw new NotFoundError('Invoice not found for fiscal outbox');
    }

    if (invoice.docType !== 'SI' || invoice.status === 'voided' || invoice.status === 'draft') {
      throw new DomainError(
        `Only posted SI invoices can be queued for fiscal reporting (got ${invoice.docType}/${invoice.status})`,
        400,
        'INVALID_FISCAL_INVOICE'
      );
    }

    const [customer] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, invoice.customerId), eq(customers.organizationId, input.organizationId)))
      .limit(1);
    const status = org.fiscalMode === 'off' ? 'skipped_off' : 'queued';
    const [inserted] = await tx
      .insert(fiscalOutboxEvents)
      .values({
        organizationId: input.organizationId,
        invoiceId: invoice.id,
        fiscalMode: org.fiscalMode,
        status,
        payloadJson: {
          sellerNtn: org.ntn ?? null,
          buyerName: customer?.businessName ?? 'Walk-in Customer',
          buyerNtn: customer?.ntn ?? null,
          invoiceNumber: invoice.invoiceNumber,
          invoiceDate: invoice.invoiceDate,
          subtotalMinor: invoice.subtotalMinor.toString(),
          taxMinor: invoice.taxMinor.toString(),
          totalMinor: invoice.totalMinor.toString(),
        },
        processedAt: status === 'skipped_off' ? new Date() : null,
      })
      .onConflictDoNothing({
        target: [fiscalOutboxEvents.organizationId, fiscalOutboxEvents.invoiceId],
      })
      .returning();

    if (!inserted) {
      const [existing] = await tx
        .select()
        .from(fiscalOutboxEvents)
        .where(and(eq(fiscalOutboxEvents.organizationId, input.organizationId), eq(fiscalOutboxEvents.invoiceId, invoice.id)))
        .limit(1);

      return { event: existing, replayed: true };
    }

    await tx
      .update(salesInvoices)
      .set({ fiscalStatus: org.fiscalMode === 'off' ? 'disabled' : 'queued' })
      .where(eq(salesInvoices.id, invoice.id));

    return { event: inserted, replayed: false };
  });
}
