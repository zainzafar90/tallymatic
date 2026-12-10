import type { JournalLineInput } from '@tezaccount/accounting-core';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { allocateWhtShares } from './tranche-journal.js';
import type { PlannedInvoiceAllocation } from './tranche-plan.js';

export function computeAdvanceRunWht(params: {
  receiptWhtMinor: bigint;
  priorAllocatedMinor: bigint;
  priorCashMinor: bigint;
  appliedMinor: bigint;
  remainingUnallocatedMinor: bigint;
}): bigint {
  const priorWht = params.priorAllocatedMinor > params.priorCashMinor
    ? params.priorAllocatedMinor - params.priorCashMinor
    : 0n;
  const remainingWht = params.receiptWhtMinor > priorWht ? params.receiptWhtMinor - priorWht : 0n;

  if (remainingWht <= 0n || params.appliedMinor <= 0n) {
    return 0n;
  }

  const shares = allocateWhtShares([params.appliedMinor, params.remainingUnallocatedMinor], remainingWht);

  return shares[0] ?? 0n;
}

export function buildAdvanceAllocationJournalLines(params: {
  voucherNo: string;
  allocationDate: string;
  customerId: string;
  appliedMinor: bigint;
  whtMinor: bigint;
  plans: PlannedInvoiceAllocation[];
}): JournalLineInput[] {
  const settledIso = `${params.allocationDate}T00:00:00.000Z`;
  const flatAllocs = params.plans.flatMap((plan) =>
    plan.allocation.allocations
      .filter((alloc) => alloc.allocatedMinor > 0n)
      .map((alloc) => ({ invoiceNumber: plan.invoice.invoiceNumber, alloc }))
  );
  const whtShares = allocateWhtShares(
    flatAllocs.map((item) => item.alloc.allocatedMinor),
    params.whtMinor
  );
  const lines: JournalLineInput[] = [
    {
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `Reclassify advance ${params.voucherNo}`,
      debitBaseMinor: params.appliedMinor,
      creditBaseMinor: 0n,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    },
  ];
  let totalCashCleared = 0n;
  let totalWhtReclassed = 0n;

  for (let idx = 0; idx < flatAllocs.length; idx += 1) {
    const item = flatAllocs[idx];

    if (!item) {
      continue;
    }

    const { alloc, invoiceNumber } = item;
    const unitWht = whtShares[idx] ?? 0n;
    const unitCash = alloc.allocatedMinor - unitWht;

    lines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `Apply ${params.voucherNo} to ${invoiceNumber}`,
      debitBaseMinor: 0n,
      creditBaseMinor: alloc.allocatedMinor,
      businessUnitId: alloc.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });

    if (unitCash > 0n) {
      totalCashCleared += unitCash;
      lines.push({
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.voucherNo} advance till due to unit`,
        debitBaseMinor: unitCash,
        creditBaseMinor: 0n,
        businessUnitId: alloc.businessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
        cashSettledAt: settledIso,
      });
    }

    if (unitWht > 0n) {
      totalWhtReclassed += unitWht;
      lines.push({
        accountCode: NOMINAL_CODES.CUSTOMER_WHT,
        description: `${params.voucherNo} advance WHT to unit`,
        debitBaseMinor: unitWht,
        creditBaseMinor: 0n,
        businessUnitId: alloc.businessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
        cashSettledAt: settledIso,
      });
    }
  }

  if (totalCashCleared > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
      description: `${params.voucherNo} advance shared till liability`,
      debitBaseMinor: 0n,
      creditBaseMinor: totalCashCleared,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  if (totalWhtReclassed > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.CUSTOMER_WHT,
      description: `${params.voucherNo} reclassify advance WHT`,
      debitBaseMinor: 0n,
      creditBaseMinor: totalWhtReclassed,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  return lines;
}
