import { and, eq } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import {
  auditLogs, costLayerConsumptions, customers, invoiceUnitSlices,
  salesInvoiceLines, salesInvoices, withTenantTx, type TezAccountDb, type TezAccountTx,
} from '@tezaccount/db';
import { minorToDecimalString, toMinor, type CreateCombinedInvoiceInput, type DocumentDraftRef } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { recordTranchePaymentInTx } from '../tranches/tranche-payment-tx.js';
import { resolveInvoiceCommissionTx } from './invoice-commission.helper.js';
import { assertActorInvoiceGuardrailsTx, assertCustomerCreditLimitTx, resolveInvoiceBranchIdTx, type InvoicePriceActor } from './invoice-guard.helper.js';
import { prepareInvoiceLinesTx, type InvoiceLineRequest } from './invoice-line-builder.js';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';

export interface CreateInvoiceCommand extends Omit<CreateCombinedInvoiceInput, 'lines' | 'overrideCreditLimit'>, InvoicePriceActor {
  overrideCreditLimit?: boolean;
  skipCreditLimitCheck?: boolean;
  skipZeroCreditLimitBlock?: boolean;
  skipPriceDiscountGuard?: boolean;
  allowArchivedForOfflinePos?: boolean;
  lines: InvoiceLineRequest[];
  organizationId: string;
  warehouseId?: string;
  idempotencyKey?: string;
}

export async function createCombinedInvoiceInTx(tx: TezAccountTx, input: CreateInvoiceCommand) {
  const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
  const branchId = await resolveInvoiceBranchIdTx(tx, input.organizationId, defaults.branchId, input.branchId);
  const warehouseId = input.warehouseId ?? defaults.mainWarehouseId;
  const [customer] = await tx.select().from(customers)
    .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, input.organizationId)))
    .for('no key update');

  if (!customer) {
    throw new NotFoundError(`Customer not found: ${input.customerId}`);
  }

  if (!input.allowArchivedForOfflinePos && customer.status !== 'active') {
    throw new DomainError(`Cannot post invoice for archived customer: ${customer.businessName}`, 400, 'ARCHIVED_CUSTOMER');
  }

  const invoiceNumber = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'SI', input.invoiceDate);
  const prepared = await prepareInvoiceLinesTx(tx, {
    organizationId: input.organizationId,
    invoiceNumber,
    invoiceDate: input.invoiceDate,
    customerId: customer.id,
    priceListId: input.priceListId, expectedTotalMinor: input.expectedTotalMinor,
    customerDiscountBps: customer.defaultDiscountBps,
    warehouseId,
    allowArchivedProducts: Boolean(input.allowArchivedForOfflinePos),
    lines: input.lines,
  });

  const guard = await assertActorInvoiceGuardrailsTx(tx, {
    organizationId: input.organizationId, actorId: input.actorId,
    isOrgAdmin: input.isOrgAdmin, permissions: input.permissions,
    lines: input.lines.map((l, i) => ({
      unitPriceMinor: l.unitPriceMinor, unitPriceMajor: l.unitPriceMajor, discountPct: l.discountPct, discountMinor: l.discountMinor,
      resolvedUnitPriceMinor: prepared.preparedLines[i]?.unitPriceMinor,
      permittedUnitPriceMinor: prepared.preparedLines[i]?.catalogueUnitPriceMinor,
      appliedDiscountBps: prepared.preparedLines[i]?.discountBps,
      permittedDiscountBps: prepared.preparedLines[i]?.defaultDiscountBps,
    })),
    overrideCreditLimit: input.overrideCreditLimit, skipPriceDiscountGuard: input.skipPriceDiscountGuard,
  });

  const receipts = input.inlineReceipts ?? (input.inlineReceipt ? [input.inlineReceipt] : []);
  const paidNow = receipts.reduce((sum, receipt) => sum + toMinor(receipt.amountMajor), 0n);

  if (input.inlineReceipts && paidNow > prepared.totalMinor) {
    throw new DomainError('Split receipts exceed the invoice total', 400, 'RECEIPTS_EXCEED_INVOICE');
  }

  await assertCustomerCreditLimitTx(tx, {
    organizationId: input.organizationId, customerId: customer.id, customerName: customer.businessName,
    creditLimitMinor: customer.creditLimitMinor, invoiceTotalMinor: prepared.totalMinor,
    inlineReceiptMajor: minorToDecimalString(paidNow),
    overrideCreditLimit: Boolean(guard.allowCreditOverride || input.skipCreditLimitCheck),
    skipZeroCreditLimitBlock: input.skipZeroCreditLimitBlock,
  });

  const journal = await postJournalInTx(tx, {
    organizationId: input.organizationId, branchId, actorId: input.actorId, voucherType: 'SI',
    voucherNo: invoiceNumber, entryDate: input.invoiceDate, reference: input.reference ?? invoiceNumber,
    memo: `Combined invoice ${invoiceNumber} for ${customer.businessName}`, lines: prepared.journalLines,
  });

  const commission = await resolveInvoiceCommissionTx(tx, {
    organizationId: input.organizationId, salespersonId: input.salespersonId,
    subtotalMinor: prepared.subtotalMinor, discountMinor: prepared.discountMinor, taxMinor: prepared.taxMinor,
  });
  const computedDueDate = input.dueDate ?? addDaysIso(input.invoiceDate, customer.termDays);
  const [invoice] = await tx
    .insert(salesInvoices)
    .values({
      organizationId: input.organizationId, branchId, docType: 'SI', invoiceNumber, customerId: customer.id,
      priceListId: prepared.resolvedPriceListId, salespersonId: commission.salespersonId,
      invoiceDate: input.invoiceDate, dueDate: computedDueDate,
      subtotalMinor: prepared.subtotalMinor, discountMinor: prepared.discountMinor, taxMinor: prepared.taxMinor,
      totalMinor: prepared.totalMinor, paidMinor: 0n, creditedMinor: 0n, balanceDueMinor: prepared.totalMinor,
      commissionMinor: commission.commissionMinor, status: 'approved', journalEntryId: journal.id,
      fiscalStatus: 'disabled', reference: input.reference, notes: input.notes,
    })
    .returning();

  if (!invoice) {
    throw new DomainError('Failed to persist sales invoice', 500, 'INVOICE_INSERT_FAILED');
  }

  const insertedLines = await tx
    .insert(salesInvoiceLines)
    .values(
      prepared.preparedLines.map((line) => ({
        organizationId: input.organizationId, invoiceId: invoice.id, lineNo: line.lineNo,
        productId: line.productId, businessUnitId: line.businessUnitId, warehouseId,
        soldProductCode: line.soldProductCode, soldProductName: line.soldProductName,
        uomId: line.uomId, lotId: line.lotId, serialNumber: line.serialNumber, qtyUom: String(line.qtyUom), qtyBase: String(line.qtyBase),
        unitPriceMinor: line.unitPriceMinor, listPriceMinor: line.catalogueUnitPriceMinor,
        priceSource: line.priceSource, discountBps: line.discountBps, discountMinor: line.discountMinor,
        taxBps: line.taxBps, taxMinor: line.taxMinor, lineTotalMinor: line.lineTotalMinor,
        claimExpiresAt: line.claimExpiresAt, lotSupplierWarrantyUntil: line.lotSupplierWarrantyUntil,
      }))
    )
    .returning();

  const consumptions = prepared.preparedLines.flatMap((line, index) => {
    if (line.alreadyRecordedConsumption) {
      return [];
    }

    const insertedLine = insertedLines[index];

    return line.splits.map((split, splitIdx) => {
      const snap = line.splitWarranties[splitIdx];

      return {
        organizationId: input.organizationId, costLayerId: split.layerId,
        consumerType: 'SI' as const, consumerId: invoice.id, invoiceLineId: insertedLine?.id,
        allocationSeq: splitIdx, warrantySnapshotCaptured: Boolean(snap),
        claimExpiresAt: snap ? snap.claimExpiresAt : line.claimExpiresAt,
        lotSupplierWarrantyUntil: snap ? snap.lotSupplierWarrantyUntil : line.lotSupplierWarrantyUntil,
        qtyConsumedBase: String(split.qtyConsumed), unitTotalCostMinor: split.unitTotalCostMinor,
        totalCostMinor: split.totalCostMinor, journalEntryId: journal.id,
      };
    });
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
    diffJson: { invoiceNumber, totalMinor: prepared.totalMinor.toString(), units: prepared.sliceTotals.size, overrideCreditLimit: Boolean(input.overrideCreditLimit) },
  });

  let inlineReceiptResult: Awaited<ReturnType<typeof recordTranchePaymentInTx>> | undefined;

  for (const receipt of receipts) {
    const posted = await recordTranchePaymentInTx(tx, {
      organizationId: input.organizationId, branchId, actorId: input.actorId, customerId: customer.id,
      invoiceId: invoice.id, paymentDate: input.invoiceDate, amountMajor: receipt.amountMajor,
      paymentMode: receipt.paymentMode, bankAccountCode: receipt.bankAccountCode,
      allocationMode: 'pro_rata', reference: receipt.reference ?? `Inline ${invoiceNumber}`, notes: receipt.notes ?? input.notes,
    });

    inlineReceiptResult ??= posted;
  }

  return { invoice, insertedLines, preparedLines: prepared.preparedLines, inlineReceiptResult };
}

export async function createCombinedInvoice(db: TezAccountDb, input: CreateInvoiceCommand & { draft?: DocumentDraftRef }) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, statusCode, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId, scope: 'sales_invoice', idempotencyKey: draftPostingKey(input),
      requestPayload: {
        draft: draftFingerprint(input), branchId: input.branchId ?? null, warehouseId: input.warehouseId ?? null, customerId: input.customerId,
        priceListId: input.priceListId === undefined ? 'auto' : input.priceListId,
        invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? null, reference: input.reference ?? null,
        notes: input.notes ?? null, salespersonId: input.salespersonId ?? null,
        expectedTotalMinor: input.expectedTotalMinor, overrideCreditLimit: Boolean(input.overrideCreditLimit),
        inlineReceipt: input.inlineReceipt ?? null, inlineReceipts: input.inlineReceipts, lines: input.lines,
      },
      statusCode: 201,
      execute: async () => {
        await consumeDocumentDraftTx(tx, input, 'invoice');
        const { invoice, insertedLines } = await createCombinedInvoiceInTx(tx, input);

        return { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, lineCount: insertedLines.length };
      },
    });

    return { invoice: { id: result.invoiceId, invoiceNumber: result.invoiceNumber }, lineCount: result.lineCount, statusCode, replayed };
  });
}
