import type { JournalLineInput } from '@tezaccount/accounting-core';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { allocateSettlementWht } from '../tranches/tranche-journal.js';
import type { PlannedBillCredit } from './supplier-bill-reconcile.js';
import type { PlannedBillAllocation } from './supplier-payment-plan.js';

export function buildSupplierCreditJournalLines(params: {
  voucherNo: string;
  supplierId: string;
  supplierName: string;
  productId: string;
  productName: string;
  unitId: string;
  stockByUnit: ReadonlyMap<string, bigint>;
  taxMinor: bigint;
  totalMinor: bigint;
  billPlan: PlannedBillCredit | null;
}): JournalLineInput[] {
  const crossOffsets = params.billPlan?.adjusted.crossOffsets ?? [];
  const crossTotal = crossOffsets.reduce((sum, co) => sum + co.amountMinor, 0n);
  const directApMinor = params.totalMinor - crossTotal;
  const lines: JournalLineInput[] = [];

  if (directApMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.TRADE_CREDITORS,
      description: `${params.voucherNo} return to ${params.supplierName}`,
      debitBaseMinor: directApMinor,
      creditBaseMinor: 0n,
      businessUnitId: params.unitId,
      partyType: 'supplier',
      partyId: params.supplierId,
    });
  }

  for (const co of crossOffsets) {
    lines.push(
      {
        accountCode: NOMINAL_CODES.TRADE_CREDITORS,
        description: `${params.voucherNo} cross-unit AP offset`,
        debitBaseMinor: co.amountMinor,
        creditBaseMinor: 0n,
        businessUnitId: co.toBusinessUnitId,
        partyType: 'supplier',
        partyId: params.supplierId,
      },
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.voucherNo} inter-unit clearing due`,
        debitBaseMinor: 0n,
        creditBaseMinor: co.amountMinor,
        businessUnitId: co.toBusinessUnitId,
      },
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.voucherNo} inter-unit clearing receivable`,
        debitBaseMinor: co.amountMinor,
        creditBaseMinor: 0n,
        businessUnitId: params.unitId,
      }
    );
  }

  for (const [businessUnitId, amount] of params.stockByUnit) {
    lines.push({
      accountCode: NOMINAL_CODES.STOCK,
      description: `${params.voucherNo} returned ${params.productName}`,
      debitBaseMinor: 0n,
      creditBaseMinor: amount,
      businessUnitId,
      productId: params.productId,
    });
  }

  if (params.taxMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.GST_CONTROL,
      description: `${params.voucherNo} input tax reversal`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.taxMinor,
      businessUnitId: params.unitId,
      productId: params.productId,
    });
  }

  return lines;
}

export function buildSupplierPaymentJournalLines(params: {
  voucherNo: string;
  paymentDate: string;
  supplierId: string;
  bankCode: string;
  cashMinor: bigint;
  whtMinor: bigint;
  unallocatedMinor: bigint;
  planned: PlannedBillAllocation[];
}): JournalLineInput[] {
  const settledIso = `${params.paymentDate}T00:00:00.000Z`;
  const flatAllocs = params.planned.flatMap((plan) =>
    plan.allocation.allocations
      .filter((alloc) => alloc.allocatedMinor > 0n)
      .map((alloc) => ({ billNumber: plan.bill.billNumber, alloc }))
  );
  const whtShares = allocateSettlementWht(
    flatAllocs.map((item) => item.alloc.allocatedMinor),
    params.whtMinor,
    params.unallocatedMinor
  );
  const distributedWht = whtShares.reduce((sum, share) => sum + share, 0n);
  const unallocatedWht = params.whtMinor - distributedWht;
  const lines: JournalLineInput[] = [];
  let sharedNetCashMinor = 0n;

  for (let index = 0; index < flatAllocs.length; index += 1) {
    const item = flatAllocs[index];

    if (!item) {
      continue;
    }

    const { alloc, billNumber } = item;
    const unitWht = whtShares[index] ?? 0n;
    const unitNetCash = alloc.allocatedMinor - unitWht;

    lines.push({
      accountCode: NOMINAL_CODES.TRADE_CREDITORS,
      description: `${params.voucherNo} settle ${billNumber}`,
      debitBaseMinor: alloc.allocatedMinor,
      creditBaseMinor: 0n,
      businessUnitId: alloc.businessUnitId,
      partyType: 'supplier',
      partyId: params.supplierId,
      cashSettledAt: settledIso,
    });

    if (unitWht > 0n) {
      lines.push({
        accountCode: NOMINAL_CODES.WHT_DEDUCTIONS,
        description: `${params.voucherNo} WHT withheld`,
        debitBaseMinor: 0n,
        creditBaseMinor: unitWht,
        businessUnitId: alloc.businessUnitId,
        partyType: 'supplier',
        partyId: params.supplierId,
        cashSettledAt: settledIso,
      });
    }

    if (unitNetCash > 0n) {
      sharedNetCashMinor += unitNetCash;
      lines.push({
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.voucherNo} unit clearing for payout`,
        debitBaseMinor: 0n,
        creditBaseMinor: unitNetCash,
        businessUnitId: alloc.businessUnitId,
        partyType: 'supplier',
        partyId: params.supplierId,
        cashSettledAt: settledIso,
      });
    }
  }

  if (sharedNetCashMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
      description: `${params.voucherNo} shared bank clearing`,
      debitBaseMinor: sharedNetCashMinor,
      creditBaseMinor: 0n,
      partyType: 'supplier',
      partyId: params.supplierId,
      cashSettledAt: settledIso,
    });
  }

  if (params.unallocatedMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.TRADE_CREDITORS,
      description: `${params.voucherNo} supplier advance`,
      debitBaseMinor: params.unallocatedMinor,
      creditBaseMinor: 0n,
      partyType: 'supplier',
      partyId: params.supplierId,
      cashSettledAt: settledIso,
    });
  }

  lines.push({
    accountCode: params.bankCode,
    description: `${params.voucherNo} supplier payout`,
    debitBaseMinor: 0n,
    creditBaseMinor: params.cashMinor,
    cashSettledAt: settledIso,
  });

  if (unallocatedWht > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.WHT_DEDUCTIONS,
      description: `${params.voucherNo} unallocated WHT`,
      debitBaseMinor: 0n,
      creditBaseMinor: unallocatedWht,
      partyType: 'supplier',
      partyId: params.supplierId,
      cashSettledAt: settledIso,
    });
  }

  return lines;
}
