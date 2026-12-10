import { and, eq } from 'drizzle-orm';
import {
  computeForeignBankRelief,
  convertTxnToBaseMinor,
  transitionInvoiceSettlement,
} from '@tallymatic/accounting-core';
import {
  accounts, auditLogs, businessUnits, invoiceUnitSlices, receiptUnitAllocations,
  supplierBills, supplierPayments, type TallymaticTx,
} from '@tallymatic/db';
import {
  CURRENCY_BY_CODE, FX_RATE_SCALE, formatExchangeRateScaled, type ExchangeRateScaled, type RecordSupplierPaymentInput,
} from '@tallymatic/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { queryForeignBankPoolTx, resolveEffectiveExchangeRateTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import { buildForeignSupplierPaymentPlan } from './supplier-payment-fx-plan.helper.js';

export async function recordForeignSupplierPaymentTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    branchId: string;
    actorId?: string;
    baseCurrency: string;
    paymentCurrency: string;
    payload: RecordSupplierPaymentInput;
    bankAccount: typeof accounts.$inferSelect;
    targetBills: Array<typeof supplierBills.$inferSelect>;
    slicesByBill: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
    unitById: Map<string, typeof businessUnits.$inferSelect>;
  }
) {
  const { organizationId, branchId, actorId, baseCurrency, paymentCurrency, payload, bankAccount, targetBills, slicesByBill, unitById } = params;
  const bankCurrency = bankAccount.currencyCode.toUpperCase();

  if (bankCurrency !== baseCurrency && bankCurrency !== paymentCurrency) {
    throw new DomainError(
      `Bank ${bankAccount.code} (${bankCurrency}) cannot settle ${paymentCurrency} bills; use ${baseCurrency} or ${paymentCurrency}`,
      400,
      'CROSS_FOREIGN_BANK_UNSUPPORTED'
    );
  }

  const foreignDigits = CURRENCY_BY_CODE.get(paymentCurrency)?.minorDigits ?? 2;
  const baseDigits = CURRENCY_BY_CODE.get(baseCurrency)?.minorDigits ?? 2;
  const cashTxnMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'payment', foreignDigits);
  const whtTxnMinor =
    payload.whtMinor !== undefined || payload.whtMajor !== undefined
      ? resolveMoneyMinor(payload.whtMinor, payload.whtMajor, 'wht', foreignDigits)
      : 0n;
  const totalSettledTxnMinor = cashTxnMinor + whtTxnMinor;

  if (cashTxnMinor <= 0n || whtTxnMinor < 0n) {
    throw new DomainError('Cash amount must be positive and WHT non-negative', 400, 'INVALID_AMOUNT');
  }

  let cashBaseMinor: bigint;
  let whtBaseMinor: bigint;
  let settlementRateStr: string;
  const bankIsForeign = bankCurrency === paymentCurrency;

  if (bankIsForeign) {
    const pool = await queryForeignBankPoolTx(tx, organizationId, bankAccount.id);

    if (!bankAccount.allowOverdraft && pool.balanceTxnMinor < cashTxnMinor) {
      throw new DomainError(`Insufficient ${paymentCurrency} balance in ${bankAccount.code} · ${bankAccount.name}`, 400, 'INSUFFICIENT_CASH_BALANCE');
    }

    const relief = computeForeignBankRelief({
      paidTxnMinor: cashTxnMinor,
      bankBalanceTxnMinor: pool.balanceTxnMinor,
      bankBalanceBaseMinor: pool.balanceBaseMinor,
    });

    cashBaseMinor = relief.relievedBaseMinor;
    const derivedScale = (cashBaseMinor * FX_RATE_SCALE + cashTxnMinor / 2n) / cashTxnMinor;

    settlementRateStr = formatExchangeRateScaled((derivedScale > 0n ? derivedScale : FX_RATE_SCALE) as ExchangeRateScaled);
    whtBaseMinor = whtTxnMinor > 0n ? convertTxnToBaseMinor(whtTxnMinor, settlementRateStr, foreignDigits, baseDigits) : 0n;
  } else {
    const fx = await resolveEffectiveExchangeRateTx(tx, {
      organizationId,
      currencyCode: paymentCurrency,
      asOfDate: payload.paymentDate,
      explicitRate: payload.exchangeRate,
    });

    settlementRateStr = fx.rateStr;
    cashBaseMinor = convertTxnToBaseMinor(cashTxnMinor, fx.rateStr, foreignDigits, baseDigits);
    whtBaseMinor = whtTxnMinor > 0n ? convertTxnToBaseMinor(whtTxnMinor, fx.rateStr, foreignDigits, baseDigits) : 0n;
  }

  const totalSettledBaseMinor = cashBaseMinor + whtBaseMinor;
  const docType = whtTxnMinor > 0n ? 'VPW' : 'VP';
  const voucherNo = await nextDocumentNumberTx(tx, organizationId, branchId, docType, payload.paymentDate);
  const plan = buildForeignSupplierPaymentPlan({
    voucherNo, paymentDate: payload.paymentDate, supplierId: payload.supplierId,
    baseCurrency, paymentCurrency, foreignDigits, bankCode: bankAccount.code, bankIsForeign,
    settlementRateStr, cashTxnMinor, cashBaseMinor, whtBaseMinor, totalSettledTxnMinor, totalSettledBaseMinor,
    payload, targetBills, slicesByBill, unitById,
  });
  const journal = await postJournalInTx(tx, {
    organizationId, branchId, actorId, voucherType: docType, voucherNo,
    entryDate: payload.paymentDate, reference: payload.reference ?? voucherNo, memo: `Supplier Payment ${voucherNo} (${paymentCurrency})`,
    lines: plan.journalLines,
  });
  const [payment] = await tx
    .insert(supplierPayments)
    .values({
      organizationId, docType, voucherNo, supplierId: payload.supplierId, paymentDate: payload.paymentDate,
      currencyCode: paymentCurrency, exchangeRate: settlementRateStr, bankAccountId: bankAccount.id,
      cashAmountTxnMinor: cashTxnMinor, whtAmountTxnMinor: whtTxnMinor, totalSettledTxnMinor, unallocatedTxnMinor: plan.unallocatedTxnMinor,
      realizedFxGainLossMinor: plan.totalSignedFx, cashAmountMinor: cashBaseMinor, whtRateCode: payload.whtRateCode ?? null,
      whtAmountMinor: whtBaseMinor, totalSettledMinor: totalSettledBaseMinor, unallocatedMinor: plan.unallocatedBaseMinor,
      journalEntryId: journal.id,
    })
    .returning();

  if (!payment) {
    throw new DomainError('Failed to persist foreign supplier payment', 500, 'SUPPLIER_PAYMENT_FAILED');
  }

  for (const upd of plan.billUpdates) {
    const rawSlices = slicesByBill.get(upd.bill.id) ?? [];

    for (const [unitId, carry] of upd.sliceCarryByUnit) {
      const sl = rawSlices.find((r) => r.businessUnitId === unitId);

      if (sl) {
        await tx
          .update(invoiceUnitSlices)
          .set({
            paidTxnMinor: sl.paidTxnMinor + carry.txn,
            remainingTxnMinor: sl.remainingTxnMinor - carry.txn,
            paidAmountMinor: sl.paidAmountMinor + carry.base,
            remainingAmountMinor: sl.remainingAmountMinor - carry.base,
            updatedAt: new Date(),
          })
          .where(eq(invoiceUnitSlices.id, sl.id));
      }

      await tx.insert(receiptUnitAllocations).values({
        organizationId, settlementType: 'VP', settlementId: payment.id, documentId: upd.bill.id,
        businessUnitId: unitId, allocationMode: payload.allocationMode,
        allocatedTxnMinor: carry.txn, allocatedAmountMinor: carry.base, cashAccountId: bankAccount.id,
      });
    }

    const nextPaidTxn = upd.bill.paidTxnMinor + upd.appliedTxn;
    const nextBalTxn = upd.bill.balanceDueTxnMinor - upd.appliedTxn;
    const nextPaidBase = upd.bill.paidMinor + upd.carryingBase;
    const nextBalBase = upd.bill.balanceDueMinor - upd.carryingBase;
    const nextStatus = transitionInvoiceSettlement(upd.bill.status, { balanceDueMinor: nextBalBase, paidMinor: nextPaidBase, creditedMinor: 0n });
    const updatedBill = await tx
      .update(supplierBills)
      .set({ paidTxnMinor: nextPaidTxn, balanceDueTxnMinor: nextBalTxn, paidMinor: nextPaidBase, balanceDueMinor: nextBalBase, status: nextStatus })
      .where(and(eq(supplierBills.id, upd.bill.id), eq(supplierBills.status, upd.bill.status)))
      .returning({ id: supplierBills.id });

    if (updatedBill.length === 0) {
      throw new StateConflictError(`Concurrent update on supplier bill ${upd.bill.billNumber}`);
    }
  }

  await tx.insert(auditLogs).values({
    organizationId, actorId, eventType: 'post', entityType: 'supplier_payment', entityId: payment.id,
    diffJson: { voucherNo, currencyCode: paymentCurrency, cashTxnMinor: cashTxnMinor.toString(), cashBaseMinor: cashBaseMinor.toString(), realizedFxGainLossMinor: plan.totalSignedFx.toString() },
  });

  return {
    id: payment.id,
    voucherNo,
    docType,
    currencyCode: paymentCurrency,
    totalSettledTxnMinor: totalSettledTxnMinor.toString(),
    totalSettledMinor: totalSettledBaseMinor.toString(),
    realizedFxGainLossMinor: plan.totalSignedFx.toString(),
  };
}
