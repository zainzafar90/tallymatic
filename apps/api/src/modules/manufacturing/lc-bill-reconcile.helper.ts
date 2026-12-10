import { and, asc, eq } from 'drizzle-orm';
import {
  splitForeignSlicesToBase,
  transitionInvoiceSettlement,
  type JournalLineInput,
} from '@tezaccount/accounting-core';
import { invoiceUnitSlices, supplierBills, type TezAccountTx } from '@tezaccount/db';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { computeStrictCarryingRelief } from '../fx/fx-context.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function reconcileLcLinkedBillTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    linkedBillId: string;
    supplierId: string;
    lcNumber: string;
    lcCurrencyCode: string;
    lcAmountMinor: bigint;
  }
): Promise<{ reclassBaseMinor: bigint; reclassRate: string; apDebitLines: JournalLineInput[] }> {
  const [bill] = await tx
    .select()
    .from(supplierBills)
    .where(
      and(
        eq(supplierBills.id, params.linkedBillId),
        eq(supplierBills.organizationId, params.organizationId),
        eq(supplierBills.supplierId, params.supplierId)
      )
    )
    .for('update');

  if (!bill || bill.status === 'voided') {
    throw new NotFoundError('Linked supplier bill not found for LC utilization');
  }

  if (bill.currencyCode.toUpperCase() !== params.lcCurrencyCode.toUpperCase()) {
    throw new DomainError(
      `LC currency (${params.lcCurrencyCode}) must match linked supplier bill currency (${bill.currencyCode})`,
      400,
      'LC_BILL_CURRENCY_MISMATCH'
    );
  }

  const billRemTxn = bill.balanceDueTxnMinor > 0n ? bill.balanceDueTxnMinor : bill.balanceDueMinor;

  if (params.lcAmountMinor > billRemTxn) {
    throw new DomainError('LC amount exceeds linked supplier bill remaining balance', 400, 'LC_EXCEEDS_BILL_BALANCE');
  }

  const reclassRate = bill.exchangeRate;
  const slices = await tx
    .select()
    .from(invoiceUnitSlices)
    .where(
      and(
        eq(invoiceUnitSlices.organizationId, params.organizationId),
        eq(invoiceUnitSlices.documentType, 'VI'),
        eq(invoiceUnitSlices.documentId, bill.id)
      )
    )
    .orderBy(asc(invoiceUnitSlices.id))
    .for('update');
  const openSlices = slices.filter((s) => s.remainingTxnMinor > 0n || s.remainingAmountMinor > 0n);
  const apDebitLines: JournalLineInput[] = [];
  let reclassBaseMinor = 0n;

  if (openSlices.length > 0) {
    const txnSplit = splitForeignSlicesToBase(
      openSlices.map((s) => ({ id: s.id, txnMinor: s.remainingTxnMinor > 0n ? s.remainingTxnMinor : s.remainingAmountMinor })),
      params.lcAmountMinor
    );

    for (const item of txnSplit) {
      const sl = openSlices.find((s) => s.id === item.id);

      if (!sl || item.baseMinor <= 0n) {
        continue;
      }

      const slRemTxn = sl.remainingTxnMinor > 0n ? sl.remainingTxnMinor : sl.remainingAmountMinor;
      const sliceBase = computeStrictCarryingRelief({
        settledTxnMinor: item.baseMinor,
        remainingTxnMinor: slRemTxn,
        remainingBaseMinor: sl.remainingAmountMinor,
        label: `LC bill ${bill.billNumber} slice`,
      });

      reclassBaseMinor += sliceBase;
      await tx
        .update(invoiceUnitSlices)
        .set({
          paidTxnMinor: sl.paidTxnMinor + item.baseMinor,
          remainingTxnMinor: slRemTxn - item.baseMinor,
          paidAmountMinor: sl.paidAmountMinor + sliceBase,
          remainingAmountMinor: sl.remainingAmountMinor - sliceBase,
          updatedAt: new Date(),
        })
        .where(eq(invoiceUnitSlices.id, sl.id));
      apDebitLines.push({
        accountCode: NOMINAL_CODES.TRADE_CREDITORS,
        description: `${params.lcNumber} reclassify AP`,
        currencyCode: params.lcCurrencyCode,
        exchangeRate: reclassRate,
        debitTxnMinor: item.baseMinor,
        creditTxnMinor: 0n,
        debitBaseMinor: sliceBase,
        creditBaseMinor: 0n,
        businessUnitId: sl.businessUnitId,
        partyType: 'supplier',
        partyId: params.supplierId,
      });
    }
  } else {
    reclassBaseMinor = computeStrictCarryingRelief({
      settledTxnMinor: params.lcAmountMinor,
      remainingTxnMinor: billRemTxn,
      remainingBaseMinor: bill.balanceDueMinor,
      label: `LC bill ${bill.billNumber}`,
    });
  }

  const nextPaidTxn = bill.paidTxnMinor + params.lcAmountMinor;
  const nextBalTxn = billRemTxn - params.lcAmountMinor;
  const nextPaidBase = bill.paidMinor + reclassBaseMinor;
  const nextBalBase = bill.balanceDueMinor - reclassBaseMinor;
  const nextBillStatus = transitionInvoiceSettlement(bill.status, {
    balanceDueMinor: nextBalBase,
    paidMinor: nextPaidBase,
    creditedMinor: 0n,
  });

  await tx
    .update(supplierBills)
    .set({
      paidTxnMinor: nextPaidTxn,
      balanceDueTxnMinor: nextBalTxn,
      paidMinor: nextPaidBase,
      balanceDueMinor: nextBalBase,
      status: nextBillStatus,
    })
    .where(eq(supplierBills.id, bill.id));

  return { reclassBaseMinor, reclassRate, apDebitLines };
}
