import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import {
  accounts, auditLogs, businessUnits, invoiceUnitSlices, supplierBills, supplierPayments,
  suppliers, withTenantTx, type TezAccountDb, type TezAccountTx,
} from '@tezaccount/db';
import type { DocumentDraftRef, RecordSupplierPaymentInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import { recordForeignSupplierPaymentTx } from './supplier-payment-fx.helper.js';
import {
  applySupplierPaymentPlansTx, buildSupplierPaymentJournalLines, buildSupplierPaymentPlan,
} from './supplier-payment-plan.js';

export interface RecordSupplierPaymentCommand extends RecordSupplierPaymentInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function recordSupplierPaymentInTx(
  tx: TezAccountTx,
  input: Omit<RecordSupplierPaymentCommand, 'idempotencyKey'>
) {
  const { organizationId, actorId, ...payload } = input;
  const [defaults, { baseCurrency }] = await Promise.all([
    resolveTenantDefaultsTx(tx, organizationId),
    resolveOrgBaseCurrencyTx(tx, organizationId),
  ]);
  const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;

  /* Lock supplier -> accounts (asc ID) -> bills -> slices */
  const [sup] = await tx.select({ id: suppliers.id }).from(suppliers)
    .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId))).for('no key update');

  if (!sup) {
    throw new NotFoundError('Supplier not found');
  }

  const lockedAccts = await tx
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.organizationId, organizationId),
        inArray(accounts.code, [
          bankCode,
          NOMINAL_CODES.TRADE_CREDITORS,
          NOMINAL_CODES.WHT_DEDUCTIONS,
          NOMINAL_CODES.FX_REALIZED_GAIN,
          NOMINAL_CODES.FX_REALIZED_LOSS,
        ])
      )
    )
    .orderBy(asc(accounts.id))
    .for('update');
  const bankAccount = lockedAccts.find((a) => a.code === bankCode);

  if (!bankAccount || !bankAccount.isBankOrCash || bankAccount.status !== 'active' || !bankAccount.allowPaymentReceipt) {
    throw new DomainError(`Account ${bankCode} is not an active payment nominal`, 400, 'INVALID_BANK_NOMINAL');
  }

  let explicitBillCurrency: string | null = null;

  if (payload.billId) {
    const [meta] = await tx.select({ currencyCode: supplierBills.currencyCode }).from(supplierBills)
      .where(and(eq(supplierBills.id, payload.billId), eq(supplierBills.supplierId, payload.supplierId))).limit(1);

    explicitBillCurrency = meta?.currencyCode?.toUpperCase() ?? null;
  }

  const requestedCurrency = payload.currencyCode?.toUpperCase() ?? explicitBillCurrency ?? bankAccount.currencyCode.toUpperCase();

  if (explicitBillCurrency && requestedCurrency !== explicitBillCurrency) {
    throw new DomainError(
      `Payment currency (${requestedCurrency}) must match supplier bill currency (${explicitBillCurrency})`,
      400,
      'CURRENCY_MISMATCH'
    );
  }

  const unitRows = await tx.select().from(businessUnits);
  const unitById = new Map(unitRows.map((u) => [u.id, u]));
  const targetBills = await tx.select().from(supplierBills).where(and(
    eq(supplierBills.supplierId, payload.supplierId), eq(supplierBills.docType, 'VI'),
    inArray(supplierBills.status, ['approved', 'partially_paid']),
    payload.billId ? eq(supplierBills.id, payload.billId) : and(
      eq(supplierBills.currencyCode, requestedCurrency), gt(supplierBills.balanceDueMinor, 0n),
      lte(supplierBills.billDate, payload.paymentDate)
    )
  )).orderBy(asc(supplierBills.billDate), asc(supplierBills.id)).for('update');

  if (payload.billId && targetBills.length === 0) {
    throw new NotFoundError('Open supplier bill not found for payment');
  }

  if (targetBills.some(bill => bill.billDate > payload.paymentDate)) {
    throw new DomainError('Payment date cannot precede supplier bill date', 400, 'PAYMENT_DATE_BEFORE_BILL');
  }

  const billIds = targetBills.map((b) => b.id);
  const allSlices = billIds.length > 0
    ? await tx.select().from(invoiceUnitSlices)
        .where(and(eq(invoiceUnitSlices.documentType, 'VI'), inArray(invoiceUnitSlices.documentId, billIds)))
        .orderBy(asc(invoiceUnitSlices.id)).for('update')
    : [];
  const slicesByBill = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const sl of allSlices) {
    const list = slicesByBill.get(sl.documentId) ?? [];

    list.push(sl);
    slicesByBill.set(sl.documentId, list);
  }

  if (requestedCurrency !== baseCurrency) {
    return recordForeignSupplierPaymentTx(tx, {
      organizationId,
      branchId: defaults.branchId,
      actorId,
      baseCurrency,
      paymentCurrency: requestedCurrency,
      payload,
      bankAccount,
      targetBills,
      slicesByBill,
      unitById,
    });
  }

  if (bankAccount.currencyCode.toUpperCase() !== baseCurrency) {
    throw new DomainError(
      `Foreign bank ${bankAccount.code} (${bankAccount.currencyCode}) cannot settle ${baseCurrency} supplier bills`,
      400,
      'BANK_CURRENCY_MISMATCH'
    );
  }

  const cashMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'payment');
  const whtMinor =
    payload.whtMinor !== undefined || payload.whtMajor !== undefined
      ? resolveMoneyMinor(payload.whtMinor, payload.whtMajor, 'wht')
      : 0n;
  const totalSettledMinor = cashMinor + whtMinor;

  if (cashMinor <= 0n || whtMinor < 0n) {
    throw new DomainError('Cash amount must be positive and WHT non-negative', 400, 'INVALID_AMOUNT');
  }

  const { planned, unallocatedMinor } = targetBills.length > 0
    ? await buildSupplierPaymentPlan(tx, payload.paymentDate, {
        targetBills, slicesByBill, unitById, totalSettledMinor,
        allocationMode: payload.allocationMode, explicitBillId: payload.billId, manualSplits: payload.manualSplits,
      })
    : { planned: [], unallocatedMinor: totalSettledMinor };
  const docType = whtMinor > 0n ? 'VPW' : 'VP';
  const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, docType, payload.paymentDate);
  const journal = await postJournalInTx(tx, {
    organizationId, branchId: defaults.branchId, actorId, voucherType: docType, voucherNo,
    entryDate: payload.paymentDate, reference: payload.reference ?? voucherNo, memo: `Supplier Payment ${voucherNo}`,
    lines: buildSupplierPaymentJournalLines({
      voucherNo, paymentDate: payload.paymentDate, supplierId: payload.supplierId,
      bankCode, cashMinor, whtMinor, unallocatedMinor, planned,
    }),
  });
  const [payment] = await tx.insert(supplierPayments).values({
    organizationId, docType, voucherNo, supplierId: payload.supplierId, paymentDate: payload.paymentDate,
    currencyCode: baseCurrency, exchangeRate: '1.00000000', bankAccountId: bankAccount.id,
    paymentMode: payload.paymentMode, reference: payload.reference?.trim() || null, notes: payload.notes?.trim() || null,
    cashAmountTxnMinor: cashMinor, whtAmountTxnMinor: whtMinor, totalSettledTxnMinor: totalSettledMinor,
    unallocatedTxnMinor: unallocatedMinor, realizedFxGainLossMinor: 0n,
    cashAmountMinor: cashMinor, whtRateCode: payload.whtRateCode ?? null,
    whtAmountMinor: whtMinor, totalSettledMinor, unallocatedMinor, journalEntryId: journal.id,
  }).returning();

  if (!payment) {
    throw new DomainError('Failed to persist supplier payment', 500, 'SUPPLIER_PAYMENT_FAILED');
  }

  await applySupplierPaymentPlansTx(tx, {
    organizationId, paymentDate: payload.paymentDate, voucherNo, journalId: journal.id, paymentId: payment.id,
    bankAccountId: bankAccount.id, whtMinor, unallocatedMinor, allocationMode: payload.allocationMode, planned, slicesByBill,
  });
  await tx.insert(auditLogs).values({
    organizationId, actorId, eventType: 'post', entityType: 'supplier_payment', entityId: payment.id,
    diffJson: { voucherNo, cashMinor: cashMinor.toString(), whtMinor: whtMinor.toString() },
  });

  return {
    id: payment.id, voucherNo, docType, currencyCode: baseCurrency,
    totalSettledTxnMinor: totalSettledMinor.toString(),
    totalSettledMinor: totalSettledMinor.toString(),
    realizedFxGainLossMinor: '0',
  };
}

export async function recordSupplierPayment(db: TezAccountDb, input: RecordSupplierPaymentCommand & { draft?: DocumentDraftRef }) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/purchases/payments',
      idempotencyKey: draftPostingKey(input),
      requestPayload: { ...payload, actorId: undefined, idempotencyKey: undefined, draft: draftFingerprint(input) },
      execute: async () => {
        await consumeDocumentDraftTx(tx, input, 'payment');

        return recordSupplierPaymentInTx(tx, input);
      },
    });

    return { payment: result, replayed };
  });
}
