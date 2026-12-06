import { eq } from 'drizzle-orm';
import {
  auditLogs,
  branches,
  costLayerConsumptions,
  customers,
  invoiceUnitSlices,
  salesInvoiceLines,
  salesInvoices,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { CreateCombinedInvoiceInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { prepareInvoiceLinesTx } from './invoice-line-builder.js';

export interface CreateInvoiceCommand extends CreateCombinedInvoiceInput {
  organizationId: string;
  warehouseId?: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function createCombinedInvoice(db: TallymaticDb, input: CreateInvoiceCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, statusCode, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'sales_invoice',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        branchId: input.branchId ?? null,
        warehouseId: input.warehouseId ?? null,
        customerId: input.customerId,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate ?? null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        salespersonId: input.salespersonId ?? null,
        lines: input.lines,
      },
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        let branchId = defaults.branchId;

        if (input.branchId) {
          const [branchRow] = await tx
            .select({ id: branches.id })
            .from(branches)
            .where(eq(branches.id, input.branchId));

          if (!branchRow) {
            throw new NotFoundError(`Branch not found: ${input.branchId}`);
          }

          branchId = branchRow.id;
        }

        const warehouseId = input.warehouseId ?? defaults.mainWarehouseId;
        const [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId));

        if (!customer) {
          throw new NotFoundError(`Customer not found: ${input.customerId}`);
        }

        const invoiceNumber = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'SI');
        const prepared = await prepareInvoiceLinesTx(tx, {
          invoiceNumber,
          invoiceDate: input.invoiceDate,
          customerId: customer.id,
          customerDiscountBps: customer.defaultDiscountBps,
          warehouseId,
          lines: input.lines,
        });

        const journal = await postJournalInTx(tx, {
          organizationId: input.organizationId,
          branchId,
          voucherType: 'SI',
          voucherNo: invoiceNumber,
          entryDate: input.invoiceDate,
          reference: input.reference ?? invoiceNumber,
          memo: `Combined invoice ${invoiceNumber} for ${customer.businessName}`,
          lines: prepared.journalLines,
        });

        const [invoice] = await tx
          .insert(salesInvoices)
          .values({
            organizationId: input.organizationId,
            branchId,
            docType: 'SI',
            invoiceNumber,
            customerId: customer.id,
            invoiceDate: input.invoiceDate,
            dueDate: input.dueDate ?? input.invoiceDate,
            subtotalMinor: prepared.subtotalMinor,
            discountMinor: prepared.discountMinor,
            taxMinor: prepared.taxMinor,
            totalMinor: prepared.totalMinor,
            paidMinor: 0n,
            creditedMinor: 0n,
            balanceDueMinor: prepared.totalMinor,
            status: 'approved',
            journalEntryId: journal.id,
            fiscalStatus: 'disabled',
            reference: input.reference,
            notes: input.notes,
          })
          .returning();

        if (!invoice) {
          throw new DomainError('Failed to persist sales invoice', 500, 'INVOICE_INSERT_FAILED');
        }

        const insertedLines = await tx
          .insert(salesInvoiceLines)
          .values(
            prepared.preparedLines.map((line) => ({
              organizationId: input.organizationId,
              invoiceId: invoice.id,
              lineNo: line.lineNo,
              productId: line.productId,
              businessUnitId: line.businessUnitId,
              warehouseId,
              lotId: line.lotId,
              qtyUom: String(line.qty),
              qtyBase: String(line.qty),
              unitPriceMinor: line.unitPriceMinor,
              discountBps: line.discountBps,
              discountMinor: line.discountMinor,
              taxBps: line.taxBps,
              taxMinor: line.taxMinor,
              lineTotalMinor: line.lineTotalMinor,
              claimExpiresAt: line.claimExpiresAt,
              lotSupplierWarrantyUntil: line.lotSupplierWarrantyUntil,
            }))
          )
          .returning();

        const consumptions = prepared.preparedLines.flatMap((line, index) => {
          const insertedLine = insertedLines[index];

          return line.splits.map((split) => ({
            organizationId: input.organizationId,
            costLayerId: split.layerId,
            consumerType: 'SI' as const,
            consumerId: invoice.id,
            invoiceLineId: insertedLine?.id,
            qtyConsumedBase: String(split.qtyConsumed),
            unitTotalCostMinor: split.unitTotalCostMinor,
            totalCostMinor: split.totalCostMinor,
            journalEntryId: journal.id,
          }));
        });

        if (consumptions.length > 0) {
          await tx.insert(costLayerConsumptions).values(consumptions);
        }

        await tx.insert(invoiceUnitSlices).values(
          [...prepared.sliceTotals.entries()].map(([unitId, amount]) => ({
            organizationId: input.organizationId,
            documentType: 'SI',
            documentId: invoice.id,
            businessUnitId: unitId,
            originalAmountMinor: amount,
            creditedAmountMinor: 0n,
            paidAmountMinor: 0n,
            remainingAmountMinor: amount,
          }))
        );

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorId: input.actorId,
          eventType: 'post',
          entityType: 'sales_invoice',
          entityId: invoice.id,
          diffJson: {
            invoiceNumber,
            totalMinor: prepared.totalMinor.toString(),
            units: prepared.sliceTotals.size,
          },
        });

        return { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, lineCount: insertedLines.length };
      },
    });

    return {
      invoice: { id: result.invoiceId, invoiceNumber: result.invoiceNumber },
      lineCount: result.lineCount,
      statusCode,
      replayed,
    };
  });
}
