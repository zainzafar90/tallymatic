import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  businessUnits,
  invoiceUnitSlices,
  supplierBills,
  supplierPayments,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { RecordSupplierPaymentInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import {
  applySupplierPaymentPlansTx,
  buildSupplierPaymentJournalLines,
  buildSupplierPaymentPlan,
} from './supplier-payment-plan.js';

export interface RecordSupplierPaymentCommand extends RecordSupplierPaymentInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function recordSupplierPayment(db: TallymaticDb, input: RecordSupplierPaymentCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/purchases/payments',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const cashMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'payment');
        const whtMinor =
          payload.whtMinor !== undefined || payload.whtMajor !== undefined
            ? resolveMoneyMinor(payload.whtMinor, payload.whtMajor, 'wht')
            : 0n;
        const totalSettledMinor = cashMinor + whtMinor;

        if (cashMinor <= 0n || whtMinor < 0n) {
          throw new DomainError('Cash amount must be positive and WHT non-negative', 400, 'INVALID_AMOUNT');
        }

        const acctRows = await tx.select().from(accounts);
        const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
        const bankAccount = acctRows.find((a) => a.code === bankCode);

        if (!bankAccount || !bankAccount.isBankOrCash || bankAccount.status !== 'active' || !bankAccount.allowPaymentReceipt) {
          throw new DomainError(`Account ${bankCode} is not an active payment nominal`, 400, 'INVALID_BANK_NOMINAL');
        }

        const [sup] = await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId)))
          .limit(1);

        if (!sup) {
          throw new NotFoundError('Supplier not found');
        }

        const unitRows = await tx.select().from(businessUnits);
        const unitById = new Map(unitRows.map((u) => [u.id, u]));
        const targetBills = payload.billId
          ? await tx
              .select()
              .from(supplierBills)
              .where(
                and(
                  eq(supplierBills.id, payload.billId),
                  eq(supplierBills.supplierId, payload.supplierId),
                  eq(supplierBills.docType, 'VI'),
                  inArray(supplierBills.status, ['approved', 'partially_paid'])
                )
              )
              .for('update')
          : await tx
              .select()
              .from(supplierBills)
              .where(
                and(
                  eq(supplierBills.supplierId, payload.supplierId),
                  eq(supplierBills.docType, 'VI'),
                  inArray(supplierBills.status, ['approved', 'partially_paid']),
                  gt(supplierBills.balanceDueMinor, 0n)
                )
              )
              .orderBy(asc(supplierBills.billDate), asc(supplierBills.id))
              .for('update');

        if (payload.billId && targetBills.length === 0) {
          throw new NotFoundError('Open supplier bill not found for payment');
        }

        const billIds = targetBills.map((b) => b.id);
        const allSlices = billIds.length > 0
          ? await tx
              .select()
              .from(invoiceUnitSlices)
              .where(
                and(
                  eq(invoiceUnitSlices.documentType, 'VI'),
                  inArray(invoiceUnitSlices.documentId, billIds)
                )
              )
              .orderBy(asc(invoiceUnitSlices.id))
              .for('update')
          : [];
        const slicesByBill = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

        for (const sl of allSlices) {
          const list = slicesByBill.get(sl.documentId) ?? [];

          list.push(sl);
          slicesByBill.set(sl.documentId, list);
        }

        const { planned, unallocatedMinor } = targetBills.length > 0
          ? buildSupplierPaymentPlan({
              targetBills,
              slicesByBill,
              unitById,
              totalSettledMinor,
              allocationMode: payload.allocationMode,
              explicitBillId: payload.billId,
              manualSplits: payload.manualSplits,
            })
          : { planned: [], unallocatedMinor: totalSettledMinor };

        const docType = whtMinor > 0n ? 'VPW' : 'VP';
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, docType, payload.paymentDate);
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: docType,
          voucherNo,
          entryDate: payload.paymentDate,
          reference: payload.reference ?? voucherNo,
          memo: `Supplier Payment ${voucherNo}`,
          lines: buildSupplierPaymentJournalLines({
            voucherNo,
            paymentDate: payload.paymentDate,
            supplierId: payload.supplierId,
            bankCode,
            cashMinor,
            whtMinor,
            unallocatedMinor,
            planned,
          }),
        });

        const [payment] = await tx
          .insert(supplierPayments)
          .values({
            organizationId,
            docType,
            voucherNo,
            supplierId: payload.supplierId,
            paymentDate: payload.paymentDate,
            bankAccountId: bankAccount.id,
            cashAmountMinor: cashMinor,
            whtRateCode: payload.whtRateCode ?? null,
            whtAmountMinor: whtMinor,
            totalSettledMinor,
            unallocatedMinor,
            journalEntryId: journal.id,
          })
          .returning();

        if (!payment) {
          throw new DomainError('Failed to persist supplier payment', 500, 'SUPPLIER_PAYMENT_FAILED');
        }

        await applySupplierPaymentPlansTx(tx, {
          organizationId,
          paymentDate: payload.paymentDate,
          voucherNo,
          journalId: journal.id,
          paymentId: payment.id,
          bankAccountId: bankAccount.id,
          whtMinor,
          allocationMode: payload.allocationMode,
          planned,
          slicesByBill,
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'supplier_payment',
          entityId: payment.id,
          diffJson: { voucherNo, cashMinor: cashMinor.toString(), whtMinor: whtMinor.toString() },
        });

        return { id: payment.id, voucherNo, docType, totalSettledMinor: totalSettledMinor.toString() };
      },
    });

    return { payment: result, replayed };
  });
}
