import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  businessUnits,
  invoiceUnitSlices,
  salesInvoices,
  salesReceipts,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { RecordTranchePaymentInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { buildTrancheJournalLines } from './tranche-journal.js';
import { assertActiveUnitCashboxes, buildTranchePlan, resolveMoneyMinor } from './tranche-plan.js';
import { applyPlannedSlicesTx } from './tranche-slice-writer.js';

export interface RecordTrancheCommand extends RecordTranchePaymentInput {
  organizationId: string;
  branchId?: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function recordTranchePayment(db: TallymaticDb, input: RecordTrancheCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, statusCode, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'tranche_payment',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        branchId: input.branchId ?? null,
        customerId: input.customerId,
        invoiceId: input.invoiceId ?? null,
        paymentDate: input.paymentDate,
        amountMajor: input.amountMajor ?? null,
        amountMinor: input.amountMinor ?? null,
        whtMajor: input.whtMajor ?? null,
        whtMinor: input.whtMinor ?? null,
        paymentMode: input.paymentMode,
        allocationMode: input.allocationMode,
        bankAccountCode: input.bankAccountCode ?? NOMINAL_CODES.CASH_ON_HAND,
        manualSplits: input.manualSplits ?? null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
      },
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        const branchId = input.branchId ?? defaults.branchId;
        const cashMinor = resolveMoneyMinor(input.amountMinor, input.amountMajor, 'payment');
        const whtMinor =
          input.whtMinor !== undefined || input.whtMajor !== undefined
            ? resolveMoneyMinor(input.whtMinor, input.whtMajor, 'wht')
            : 0n;
        const totalSettledMinor = cashMinor + whtMinor;

        if (cashMinor <= 0n || whtMinor < 0n) {
          throw new DomainError('Payment amount must be positive and WHT non-negative', 400, 'INVALID_AMOUNT');
        }

        const acctRows = await tx.select().from(accounts);
        const accountIdMap = new Map(acctRows.map((row) => [row.code, row.id]));
        const accountCodeById = new Map(acctRows.map((row) => [row.id, row.code]));
        const bankCode = input.bankAccountCode ?? NOMINAL_CODES.CASH_ON_HAND;
        const bankAccount = acctRows.find((row) => row.code === bankCode);

        if (
          !bankAccount ||
          !bankAccount.isBankOrCash ||
          bankAccount.status !== 'active' ||
          !bankAccount.allowPaymentReceipt
        ) {
          throw new DomainError(
            `Account ${bankCode} is not an active payment-enabled bank or cash nominal`,
            400,
            'INVALID_BANK_NOMINAL'
          );
        }

        const unitRows = await tx.select().from(businessUnits);
        const unitById = new Map(unitRows.map((unit) => [unit.id, unit]));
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
          throw new NotFoundError('No open invoices found to allocate tranche payment');
        }

        const invoiceIds = targetInvoices.map((inv) => inv.id);
        const allSlices = await tx
          .select()
          .from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invoiceIds)))
          .orderBy(asc(invoiceUnitSlices.id))
          .for('update');
        const invoiceSlicesMap = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

        for (const slice of allSlices) {
          const list = invoiceSlicesMap.get(slice.documentId) ?? [];

          list.push(slice);
          invoiceSlicesMap.set(slice.documentId, list);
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

        if (input.paymentMode === 'cash') {
          const unitIds = new Set(plans.flatMap((p) => p.allocation.allocations.filter((a) => a.allocatedMinor > 0n).map((a) => a.businessUnitId)));

          assertActiveUnitCashboxes(unitRows, acctRows, unitIds);
        }

        const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'SR');
        const journal = await postJournalInTx(tx, {
          organizationId: input.organizationId,
          branchId,
          actorId: input.actorId,
          voucherType: 'SR',
          voucherNo,
          entryDate: input.paymentDate,
          reference: input.reference ?? voucherNo,
          memo: `Tranche ${voucherNo} (${input.allocationMode})`,
          accountIdMap,
          lines: buildTrancheJournalLines({
            voucherNo,
            paymentDate: input.paymentDate,
            customerId: input.customerId,
            bankCode,
            paymentMode: input.paymentMode,
            cashMinor,
            whtMinor,
            unallocatedMinor,
            plans,
            unitById,
            accountCodeById,
          }),
        });

        const [receipt] = await tx
          .insert(salesReceipts)
          .values({
            organizationId: input.organizationId,
            branchId,
            docType: 'SR',
            voucherNo,
            customerId: input.customerId,
            receiptDate: input.paymentDate,
            bankAccountId: bankAccount.id,
            paymentMode: input.paymentMode,
            allocationMode: input.allocationMode,
            cashAmountMinor: cashMinor,
            whtAmountMinor: whtMinor,
            totalSettledMinor,
            unallocatedMinor,
            journalEntryId: journal.id,
            reference: input.reference,
            notes: input.notes,
          })
          .returning();

        if (!receipt) {
          throw new DomainError('Failed to persist sales receipt', 500, 'RECEIPT_INSERT_FAILED');
        }

        await applyPlannedSlicesTx(tx, {
          organizationId: input.organizationId,
          paymentDate: input.paymentDate,
          paymentMode: input.paymentMode,
          allocationMode: input.allocationMode,
          bankAccountId: bankAccount.id,
          whtMinor,
          receiptId: receipt.id,
          voucherNo,
          journalId: journal.id,
          plans,
          invoiceSlicesMap,
          unitById,
        });

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorId: input.actorId,
          eventType: 'post',
          entityType: 'sales_receipt',
          entityId: receipt.id,
          diffJson: { voucherNo, totalSettledMinor: totalSettledMinor.toString(), mode: input.allocationMode },
        });

        return { receiptId: receipt.id, voucherNo };
      },
    });

    return { receipt: { id: result.receiptId }, voucherNo: result.voucherNo, statusCode, replayed };
  });
}
