import {
  allocateLumpSumAcrossInvoices,
  allocateTranche,
  computeSettlementFxPlug,
  splitForeignSlicesToBase,
  type DivisionSlice,
  type JournalLineInput,
} from '@tallymatic/accounting-core';
import type { businessUnits, invoiceUnitSlices, supplierBills } from '@tallymatic/db';
import type { RecordSupplierPaymentInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export interface ForeignBillSettlementUpdate {
  bill: typeof supplierBills.$inferSelect;
  appliedTxn: bigint;
  carryingBase: bigint;
  sliceCarryByUnit: Map<string, { txn: bigint; base: bigint }>;
}

export function buildForeignSupplierPaymentPlan(params: {
  voucherNo: string;
  paymentDate: string;
  supplierId: string;
  baseCurrency: string;
  paymentCurrency: string;
  foreignDigits: number;
  bankCode: string;
  bankIsForeign: boolean;
  settlementRateStr: string;
  cashTxnMinor: bigint;
  cashBaseMinor: bigint;
  whtBaseMinor: bigint;
  totalSettledTxnMinor: bigint;
  totalSettledBaseMinor: bigint;
  payload: RecordSupplierPaymentInput;
  targetBills: Array<typeof supplierBills.$inferSelect>;
  slicesByBill: Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>;
  unitById: Map<string, typeof businessUnits.$inferSelect>;
}): {
  journalLines: JournalLineInput[];
  billUpdates: ForeignBillSettlementUpdate[];
  unallocatedTxnMinor: bigint;
  unallocatedBaseMinor: bigint;
  totalSignedFx: bigint;
} {
  const { payload, targetBills, slicesByBill, unitById, foreignDigits } = params;
  const openDocs: Array<{ invoiceId: string; invoiceDate: string; slices: DivisionSlice[] }> = targetBills.map((bill) => ({
    invoiceId: bill.id,
    invoiceDate: bill.billDate,
    slices: (slicesByBill.get(bill.id) ?? []).map((sl) => ({
      businessUnitId: sl.businessUnitId,
      priorityRank: unitById.get(sl.businessUnitId)?.priorityRank ?? 100,
      originalAmountMinor: sl.originalTxnMinor,
      creditedAmountMinor: sl.creditedTxnMinor,
      paidAmountMinor: sl.paidTxnMinor,
      remainingAmountMinor: sl.remainingTxnMinor,
    })),
  }));
  const manualAllocations = payload.manualSplits?.map((m) => ({
    businessUnitId: m.businessUnitId,
    amountMinor: resolveMoneyMinor(m.amountMinor, m.amountMajor, 'manual split', foreignDigits),
  }));
  const plannedBills: Array<{ bill: typeof supplierBills.$inferSelect; allocation: ReturnType<typeof allocateTranche> }> = [];
  let unallocatedTxnMinor = params.totalSettledTxnMinor;

  if (payload.billId && openDocs[0] && targetBills[0]) {
    const alloc = allocateTranche(openDocs[0].slices, params.totalSettledTxnMinor, payload.allocationMode, manualAllocations);

    plannedBills.push({ bill: targetBills[0], allocation: alloc });
    unallocatedTxnMinor = alloc.unallocatedSurplusMinor;
  } else if (targetBills.length > 0) {
    if (payload.allocationMode === 'manual') {
      throw new DomainError('Manual splits require an explicit billId', 400, 'MANUAL_REQUIRES_BILL');
    }

    const lump = allocateLumpSumAcrossInvoices(openDocs, params.totalSettledTxnMinor, payload.allocationMode);

    unallocatedTxnMinor = lump.unallocatedCustomerAdvanceMinor;

    for (const item of lump.perInvoice) {
      const bill = targetBills.find((b) => b.id === item.invoiceId);

      if (bill) {
        plannedBills.push({ bill, allocation: item.allocation });
      }
    }
  }

  const baseBuckets: Array<{ id: string; txnMinor: bigint }> = plannedBills.map((p) => ({
    id: p.bill.id,
    txnMinor: p.allocation.appliedMinor,
  }));

  if (unallocatedTxnMinor > 0n) {
    baseBuckets.push({ id: '__unallocated__', txnMinor: unallocatedTxnMinor });
  }

  const settledBaseSplit = new Map(splitForeignSlicesToBase(baseBuckets, params.totalSettledBaseMinor).map((r) => [r.id, r.baseMinor]));
  const unallocatedBaseMinor = settledBaseSplit.get('__unallocated__') ?? 0n;
  const settledIso = `${params.paymentDate}T00:00:00.000Z`;
  const journalLines: JournalLineInput[] = [];
  const billUpdates: ForeignBillSettlementUpdate[] = [];
  let totalSignedFx = 0n;

  for (const plan of plannedBills) {
    const appliedTxn = plan.allocation.appliedMinor;

    if (appliedTxn <= 0n) {
      continue;
    }

    const billSettledBase = settledBaseSplit.get(plan.bill.id) ?? 0n;
    const plug = computeSettlementFxPlug({
      settledTxnMinor: appliedTxn,
      remainingTxnMinor: plan.bill.balanceDueTxnMinor,
      remainingBaseMinor: plan.bill.balanceDueMinor,
      settlementBaseMinor: billSettledBase,
    });

    totalSignedFx += plug.signedFxGainLossMinor;
    const rawSlices = slicesByBill.get(plan.bill.id) ?? [];
    const nonZeroAllocs = plan.allocation.allocations.filter((a) => a.allocatedMinor > 0n);
    const sliceCarryByUnit = new Map<string, { txn: bigint; base: bigint }>();
    let exactBaseUsed = 0n;
    const partialSlices: Array<{ id: string; txnMinor: bigint }> = [];

    for (const a of nonZeroAllocs) {
      const dbSlice = rawSlices.find((r) => r.businessUnitId === a.businessUnitId);

      if (dbSlice && a.allocatedMinor === dbSlice.remainingTxnMinor) {
        sliceCarryByUnit.set(a.businessUnitId, { txn: a.allocatedMinor, base: dbSlice.remainingAmountMinor });
        exactBaseUsed += dbSlice.remainingAmountMinor;
      } else {
        partialSlices.push({ id: a.businessUnitId, txnMinor: a.allocatedMinor });
      }
    }

    if (partialSlices.length > 0) {
      const remCarry = plug.carryingRelievedBaseMinor - exactBaseUsed;

      for (const s of splitForeignSlicesToBase(partialSlices, remCarry)) {
        sliceCarryByUnit.set(s.id, { txn: s.txnMinor, base: s.baseMinor });
      }
    }

    for (const [unitId, carry] of sliceCarryByUnit) {
      journalLines.push({
        accountCode: NOMINAL_CODES.TRADE_CREDITORS,
        description: `${params.voucherNo} settle ${plan.bill.billNumber}`,
        currencyCode: params.paymentCurrency,
        exchangeRate: plan.bill.exchangeRate,
        debitTxnMinor: carry.txn,
        creditTxnMinor: 0n,
        debitBaseMinor: carry.base,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
        partyType: 'supplier',
        partyId: params.supplierId,
        cashSettledAt: settledIso,
      });
    }

    billUpdates.push({ bill: plan.bill, appliedTxn, carryingBase: plug.carryingRelievedBaseMinor, sliceCarryByUnit });
  }

  if (unallocatedTxnMinor > 0n) {
    journalLines.push({
      accountCode: NOMINAL_CODES.TRADE_CREDITORS,
      description: `${params.voucherNo} supplier advance (${params.paymentCurrency})`,
      currencyCode: params.paymentCurrency,
      exchangeRate: params.settlementRateStr,
      debitTxnMinor: unallocatedTxnMinor,
      creditTxnMinor: 0n,
      debitBaseMinor: unallocatedBaseMinor,
      creditBaseMinor: 0n,
      partyType: 'supplier',
      partyId: params.supplierId,
      cashSettledAt: settledIso,
    });
  }

  if (totalSignedFx < 0n) {
    journalLines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_LOSS, description: `${params.voucherNo} realized FX loss`, currencyCode: params.baseCurrency, debitBaseMinor: -totalSignedFx, creditBaseMinor: 0n, cashSettledAt: settledIso });
  }

  journalLines.push(
    params.bankIsForeign
      ? { accountCode: params.bankCode, description: `${params.voucherNo} ${params.paymentCurrency} payout`, currencyCode: params.paymentCurrency, exchangeRate: params.settlementRateStr, debitTxnMinor: 0n, creditTxnMinor: params.cashTxnMinor, debitBaseMinor: 0n, creditBaseMinor: params.cashBaseMinor, cashSettledAt: settledIso }
      : { accountCode: params.bankCode, description: `${params.voucherNo} supplier payout`, currencyCode: params.baseCurrency, debitBaseMinor: 0n, creditBaseMinor: params.cashBaseMinor, cashSettledAt: settledIso }
  );

  if (params.whtBaseMinor > 0n) {
    journalLines.push({ accountCode: NOMINAL_CODES.WHT_DEDUCTIONS, description: `${params.voucherNo} WHT withheld`, currencyCode: params.baseCurrency, debitBaseMinor: 0n, creditBaseMinor: params.whtBaseMinor, partyType: 'supplier', partyId: params.supplierId, cashSettledAt: settledIso });
  }

  if (totalSignedFx > 0n) {
    journalLines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_GAIN, description: `${params.voucherNo} realized FX gain`, currencyCode: params.baseCurrency, debitBaseMinor: 0n, creditBaseMinor: totalSignedFx, cashSettledAt: settledIso });
  }

  return { journalLines, billUpdates, unallocatedTxnMinor, unallocatedBaseMinor, totalSignedFx };
}
