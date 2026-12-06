import { and, asc, eq, gt } from 'drizzle-orm';
import { transitionInvoiceSettlement, type JournalLineInput } from '@tallymatic/accounting-core';
import {
  auditLogs,
  businessUnits,
  interUnitClearingEntries,
  invoiceUnitSlices,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { toMinor, type RecordTranchePaymentInput } from '@tallymatic/shared';
import { runIdempotentTx, StateConflictError } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { getAccountIdMapTx, postJournalInTx } from '../ledger/journal-writer.js';
import { buildTranchePlan } from './tranche-plan.js';

export interface RecordTrancheCommand extends RecordTranchePaymentInput {
  organizationId: string;
  branchId?: string;
  idempotencyKey?: string;
}

export async function recordTranchePayment(db: TallymaticDb, input: RecordTrancheCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'tranche_payment',
      idempotencyKey: input.idempotencyKey,
      execute: async () => {
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const branchId = input.branchId ?? defaults.branchId;
    const cashMinor = toMinor(input.amountMajor);
    const whtMinor = toMinor(input.whtMajor ?? 0);
    const totalSettledMinor = cashMinor + whtMinor;

    const unitRows = await tx.select().from(businessUnits);
    const unitById = new Map(unitRows.map((unit) => [unit.id, unit]));
    const accountIds = await getAccountIdMapTx(tx);
    const bankCode = input.bankAccountCode || '230901';
    const bankAccountId = accountIds.get(bankCode);
    if (!bankAccountId) throw new Error(`Unknown bank/cash account: ${bankCode}`);

    const targetInvoices = input.invoiceId
      ? await tx
          .select()
          .from(salesInvoices)
          .where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.customerId, input.customerId)))
          .for('update')
      : await tx
          .select()
          .from(salesInvoices)
          .where(and(eq(salesInvoices.customerId, input.customerId), gt(salesInvoices.balanceDueMinor, 0n)))
          .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.id))
          .for('update');

    if (targetInvoices.length === 0) {
      throw new Error('No open invoices found to allocate tranche payment');
    }

    const invoiceSlicesMap = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();
    for (const invoice of targetInvoices) {
      const locked = await tx
        .select()
        .from(invoiceUnitSlices)
        .where(and(eq(invoiceUnitSlices.documentType, 'SI'), eq(invoiceUnitSlices.documentId, invoice.id)))
        .for('update');
      invoiceSlicesMap.set(invoice.id, locked);
    }

    const { plans, unallocatedMinor } = buildTranchePlan({
      targetInvoices,
      invoiceSlicesMap,
      unitById,
      totalSettledMinor,
      allocationMode: input.allocationMode,
      explicitInvoiceId: input.invoiceId,
      manualSplits: input.manualSplits,
    });

    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'SR');
    const settledIso = `${input.paymentDate}T00:00:00.000Z`;
    const journalLinesToPost: JournalLineInput[] = [
      {
        accountCode: bankCode, description: `Tranche ${voucherNo}`,
        debitBaseMinor: cashMinor, creditBaseMinor: 0n,
        partyType: 'customer', partyId: input.customerId, cashSettledAt: settledIso,
      },
    ];
    if (whtMinor > 0n) {
      journalLinesToPost.push({
        accountCode: '230401', description: `Customer WHT ${voucherNo}`,
        debitBaseMinor: whtMinor, creditBaseMinor: 0n, partyType: 'customer', partyId: input.customerId,
      });
    }

    for (const plan of plans) {
      for (const alloc of plan.allocation.allocations) {
        if (alloc.allocatedMinor <= 0n) continue;
        journalLinesToPost.push({
          accountCode: '230201', description: `${voucherNo} ${plan.invoice.invoiceNumber}`,
          debitBaseMinor: 0n, creditBaseMinor: alloc.allocatedMinor,
          businessUnitId: alloc.businessUnitId, partyType: 'customer',
          partyId: input.customerId, cashSettledAt: settledIso,
        });
      }
    }
    if (unallocatedMinor > 0n) {
      journalLinesToPost.push({
        accountCode: '120501', description: `Unallocated customer advance ${voucherNo}`,
        debitBaseMinor: 0n, creditBaseMinor: unallocatedMinor, partyType: 'customer', partyId: input.customerId,
      });
    }

    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId, branchId, voucherType: 'SR', voucherNo,
      entryDate: input.paymentDate, reference: input.reference ?? voucherNo,
      memo: `Tranche ${voucherNo} (${input.allocationMode})`, lines: journalLinesToPost,
    });

    const [receipt] = await tx
      .insert(salesReceipts)
      .values({
        organizationId: input.organizationId, branchId, docType: 'SR', voucherNo,
        customerId: input.customerId, receiptDate: input.paymentDate, bankAccountId,
        paymentMode: input.paymentMode, allocationMode: input.allocationMode,
        cashAmountMinor: cashMinor, whtAmountMinor: whtMinor, totalSettledMinor,
        unallocatedMinor, journalEntryId: journal.id, reference: input.reference, notes: input.notes,
      })
      .returning();

    for (const plan of plans) {
      const rawSlices = invoiceSlicesMap.get(plan.invoice.id) ?? [];
      for (const updated of plan.allocation.updatedSlices) {
        const dbSlice = rawSlices.find((row) => row.businessUnitId === updated.businessUnitId);
        if (!dbSlice) continue;
        await tx
          .update(invoiceUnitSlices)
          .set({
            paidAmountMinor: updated.paidAmountMinor,
            remainingAmountMinor: updated.remainingAmountMinor,
            updatedAt: new Date(),
          })
          .where(eq(invoiceUnitSlices.id, dbSlice.id));
      }

      const nextPaid = plan.invoice.paidMinor + plan.allocation.appliedMinor;
      const nextBal = plan.invoice.balanceDueMinor - plan.allocation.appliedMinor;
      const nextStatus = transitionInvoiceSettlement(plan.invoice.status, {
        balanceDueMinor: nextBal,
        paidMinor: nextPaid,
        creditedMinor: plan.invoice.creditedMinor,
      });
      const updatedInvoice = await tx
        .update(salesInvoices)
        .set({ paidMinor: nextPaid, balanceDueMinor: nextBal, status: nextStatus })
        .where(and(eq(salesInvoices.id, plan.invoice.id), eq(salesInvoices.status, plan.invoice.status)))
        .returning({ id: salesInvoices.id });
      if (updatedInvoice.length === 0) {
        throw new StateConflictError(`Concurrent state update on invoice ${plan.invoice.invoiceNumber}`);
      }

      for (const alloc of plan.allocation.allocations) {
        if (alloc.allocatedMinor <= 0n) continue;
        await tx.insert(receiptUnitAllocations).values({
          organizationId: input.organizationId, settlementType: 'SR', settlementId: receipt!.id,
          documentId: plan.invoice.id, businessUnitId: alloc.businessUnitId,
          allocationMode: input.allocationMode, allocatedAmountMinor: alloc.allocatedMinor, cashAccountId: bankAccountId,
        });

        const unit = unitById.get(alloc.businessUnitId);
        if (!unit?.defaultCashAccountId) {
          await tx.insert(interUnitClearingEntries).values({
            organizationId: input.organizationId, entryDate: input.paymentDate,
            reason: 'shared_till_collection', fromUnitId: null, toUnitId: alloc.businessUnitId,
            amountMinor: alloc.allocatedMinor, sourceEntityType: 'sales_receipt',
            sourceEntityId: receipt!.id, journalEntryId: journal.id,
            notes: `${voucherNo} (${plan.invoice.invoiceNumber})`,
          });
        }
      }
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId, eventType: 'post', entityType: 'sales_receipt',
      entityId: receipt!.id, diffJson: { voucherNo, totalSettledMinor: totalSettledMinor.toString(), mode: input.allocationMode },
    });

    return { receiptId: receipt!.id, voucherNo };
      },
    });
    return { receipt: { id: result.receiptId }, voucherNo: result.voucherNo, replayed };
  });
}
