import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  businessUnits,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  salesReceipts,
  type TezAccountTx,
} from '@tezaccount/db';
import type { RecordTranchePaymentInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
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

export async function recordTranchePaymentInTx(tx: TezAccountTx, input: RecordTrancheCommand) {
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

  if (!bankAccount || !bankAccount.isBankOrCash || bankAccount.status !== 'active' || !bankAccount.allowPaymentReceipt) {
    throw new DomainError(`Account ${bankCode} is not an active payment-enabled bank or cash nominal`, 400, 'INVALID_BANK_NOMINAL');
  }

  /* Lock customer BEFORE locking invoices to match refund/void/allocate lock order */
  const [cust] = await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, input.organizationId))).for('no key update');

  if (!cust) {
    throw new NotFoundError('Customer not found');
  }

  const unitRows = await tx.select().from(businessUnits);
  const unitById = new Map(unitRows.map((unit) => [unit.id, unit]));
  const requestedIds = input.invoiceAllocations?.map((item) => item.invoiceId) ?? [];
  const targetInvoices = input.invoiceId
    ? await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.id, input.invoiceId),
            eq(salesInvoices.customerId, input.customerId),
            eq(salesInvoices.docType, 'SI'),
            inArray(salesInvoices.status, ['approved', 'partially_paid'])
          )
        )
        .for('update')
    : await tx
        .select()
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.customerId, input.customerId),
            eq(salesInvoices.docType, 'SI'),
            inArray(salesInvoices.status, ['approved', 'partially_paid']),
            gt(salesInvoices.balanceDueMinor, 0n),
            requestedIds.length > 0 ? inArray(salesInvoices.id, requestedIds) : lte(salesInvoices.invoiceDate, input.paymentDate)
          )
        )
        .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.id))
        .for('update');

  if (input.invoiceId && targetInvoices.length === 0) {
    throw new NotFoundError('Open invoice not found to allocate tranche payment');
  }

  for (const inv of targetInvoices) {
    if (inv.invoiceDate > input.paymentDate) {
      throw new DomainError(
        `Payment date (${input.paymentDate}) cannot precede invoice ${inv.invoiceNumber} date (${inv.invoiceDate})`,
        400,
        'PAYMENT_DATE_BEFORE_INVOICE'
      );
    }
  }

  const invoiceIds = targetInvoices.map((inv) => inv.id);
  const allSlices = invoiceIds.length > 0
    ? await tx
        .select()
        .from(invoiceUnitSlices)
        .where(and(eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invoiceIds)))
        .orderBy(asc(invoiceUnitSlices.id))
        .for('update')
    : [];
  const invoiceSlicesMap = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const slice of allSlices) {
    const list = invoiceSlicesMap.get(slice.documentId) ?? [];

    list.push(slice);
    invoiceSlicesMap.set(slice.documentId, list);
  }

  const { plans, unallocatedMinor } = !input.holdAsAdvance && (targetInvoices.length > 0 || requestedIds.length > 0)
    ? await buildTranchePlan(tx, input.paymentDate, {
        targetInvoices,
        invoiceSlicesMap,
        unitById,
        totalSettledMinor,
        allocationMode: input.allocationMode,
        explicitInvoiceId: input.invoiceId,
        holdAsAdvance: input.holdAsAdvance,
        invoiceAllocations: input.invoiceAllocations,
        manualSplits: input.manualSplits,
      })
    : { plans: [], unallocatedMinor: totalSettledMinor };

  if (input.paymentMode === 'cash') {
    const unitIds = new Set(
      plans.flatMap((p) =>
        p.allocation.allocations.filter((a) => a.allocatedMinor > 0n).map((a) => a.businessUnitId)
      )
    );

    assertActiveUnitCashboxes(unitRows, acctRows, unitIds);
  }

  const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'SR', input.paymentDate);
  const journal = await postJournalInTx(tx, {
    organizationId: input.organizationId, branchId, actorId: input.actorId, voucherType: 'SR', voucherNo,
    entryDate: input.paymentDate, reference: input.reference ?? voucherNo, memo: `Customer Receipt ${voucherNo}`,
    accountIdMap,
    lines: buildTrancheJournalLines({
      voucherNo, paymentDate: input.paymentDate, customerId: input.customerId, bankCode,
      paymentMode: input.paymentMode, cashMinor, whtMinor, unallocatedMinor, plans, unitById, accountCodeById,
    }),
  });

  const [receipt] = await tx
    .insert(salesReceipts)
    .values({
      organizationId: input.organizationId, branchId, docType: 'SR', voucherNo, customerId: input.customerId,
      receiptDate: input.paymentDate, bankAccountId: bankAccount.id, paymentMode: input.paymentMode,
      allocationMode: input.allocationMode, cashAmountMinor: cashMinor, whtAmountMinor: whtMinor,
      totalSettledMinor, unallocatedMinor, journalEntryId: journal.id, reference: input.reference, notes: input.notes,
    })
    .returning();

  if (!receipt) {
    throw new DomainError('Failed to persist sales receipt', 500, 'RECEIPT_INSERT_FAILED');
  }

  await applyPlannedSlicesTx(tx, {
    organizationId: input.organizationId, paymentDate: input.paymentDate, paymentMode: input.paymentMode,
    allocationMode: input.allocationMode, bankAccountId: bankAccount.id, whtMinor, unallocatedMinor,
    receiptId: receipt.id, voucherNo, journalId: journal.id, plans, invoiceSlicesMap, unitById,
  });

  await tx.insert(auditLogs).values({
    organizationId: input.organizationId, actorId: input.actorId, eventType: 'post', entityType: 'sales_receipt',
    entityId: receipt.id, diffJson: { voucherNo, totalSettledMinor: totalSettledMinor.toString(), mode: input.allocationMode },
  });

  return { receiptId: receipt.id, voucherNo };
}
