import type { JournalLineInput } from '@tezaccount/accounting-core';
import type { businessUnits } from '@tezaccount/db';
import type { MinorUnits } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import type { PlannedInvoiceAllocation } from './tranche-plan.js';

type UnitRow = typeof businessUnits.$inferSelect;

export interface BuildTrancheJournalParams {
  voucherNo: string;
  paymentDate: string;
  customerId: string;
  bankCode: string;
  paymentMode?: string;
  cashMinor: MinorUnits;
  whtMinor: MinorUnits;
  unallocatedMinor: MinorUnits;
  plans: PlannedInvoiceAllocation[];
  unitById: Map<string, UnitRow>;
  accountCodeById: Map<string, string>;
}

export function allocateWhtShares(amounts: MinorUnits[], totalWht: MinorUnits): MinorUnits[] {
  const totalAmt = amounts.reduce((sum, item) => sum + item, 0n);

  if (totalWht <= 0n || totalAmt <= 0n) {
    return amounts.map(() => 0n);
  }

  const cappedWht = totalWht <= totalAmt ? totalWht : totalAmt;
  const rows = amounts.map((amt, index) => {
    const num = amt * cappedWht;

    return { index, share: num / totalAmt, rem: num % totalAmt, cap: amt };
  });
  let left = cappedWht - rows.reduce((sum, row) => sum + row.share, 0n);

  rows.sort((a, b) => {
    if (b.rem !== a.rem) {
      return b.rem > a.rem ? 1 : -1;
    }

    return a.index - b.index;
  });

  for (const row of rows) {
    if (left <= 0n) {
      break;
    }

    if (row.share < row.cap) {
      row.share += 1n;
      left -= 1n;
    }
  }

  const out: MinorUnits[] = new Array<MinorUnits>(amounts.length).fill(0n);

  for (const row of rows) {
    out[row.index] = row.share;
  }

  return out;
}

export function allocateSettlementWht(amounts: bigint[], totalWht: bigint, advance: bigint) {
  if (advance <= 0n || totalWht <= 0n) {
    return allocateWhtShares(amounts, totalWht);
  }

  const applied = amounts.reduce((sum, amount) => sum + amount, 0n);
  const [allocatedWht] = allocateWhtShares([applied, advance], totalWht);

  return allocateWhtShares(amounts, allocatedWht ?? 0n);
}

export function buildTrancheJournalLines(params: BuildTrancheJournalParams): JournalLineInput[] {
  const settledIso = `${params.paymentDate}T00:00:00.000Z`;
  const flatAllocs = params.plans.flatMap((plan) =>
    plan.allocation.allocations
      .filter((alloc) => alloc.allocatedMinor > 0n)
      .map((alloc) => ({ invoiceNumber: plan.invoice.invoiceNumber, alloc }))
  );

  const whtShares = allocateSettlementWht(
    flatAllocs.map((item) => item.alloc.allocatedMinor),
    params.whtMinor,
    params.unallocatedMinor
  );
  const distributedWht = whtShares.reduce((sum, share) => sum + share, 0n);
  const unallocatedWht = params.whtMinor - distributedWht;
  const unallocatedCash = params.unallocatedMinor - unallocatedWht;

  const lines: JournalLineInput[] = [];
  let sharedTillCashMinor = 0n;

  for (let index = 0; index < flatAllocs.length; index += 1) {
    const item = flatAllocs[index];

    if (!item) {
      continue;
    }

    const { alloc, invoiceNumber } = item;
    const unitWht = whtShares[index] ?? 0n;
    const unitCash = alloc.allocatedMinor - unitWht;
    const unit = params.unitById.get(alloc.businessUnitId);
    const allowDirectUnitCash = (params.paymentMode ?? 'cash') === 'cash';
    const directCashCode =
      allowDirectUnitCash && unit?.defaultCashAccountId
        ? params.accountCodeById.get(unit.defaultCashAccountId)
        : undefined;

    if (unitCash > 0n) {
      if (directCashCode) {
        lines.push({
          accountCode: directCashCode,
          description: `${params.voucherNo} direct unit receipt`,
          debitBaseMinor: unitCash,
          creditBaseMinor: 0n,
          businessUnitId: alloc.businessUnitId,
          partyType: 'customer',
          partyId: params.customerId,
          cashSettledAt: settledIso,
        });
      } else {
        sharedTillCashMinor += unitCash;
        lines.push({
          accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
          description: `${params.voucherNo} till due to unit`,
          debitBaseMinor: unitCash,
          creditBaseMinor: 0n,
          businessUnitId: alloc.businessUnitId,
          partyType: 'customer',
          partyId: params.customerId,
          cashSettledAt: settledIso,
        });
      }
    }

    if (unitWht > 0n) {
      lines.push({
        accountCode: NOMINAL_CODES.CUSTOMER_WHT,
        description: `${params.voucherNo} customer WHT`,
        debitBaseMinor: unitWht,
        creditBaseMinor: 0n,
        businessUnitId: alloc.businessUnitId,
        partyType: 'customer',
        partyId: params.customerId,
        cashSettledAt: settledIso,
      });
    }

    lines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `${params.voucherNo} ${invoiceNumber}`,
      debitBaseMinor: 0n,
      creditBaseMinor: alloc.allocatedMinor,
      businessUnitId: alloc.businessUnitId,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  const sharedBankDebit = sharedTillCashMinor + (unallocatedCash > 0n ? unallocatedCash : 0n);

  if (sharedBankDebit > 0n) {
    lines.unshift({
      accountCode: params.bankCode,
      description: `Customer Receipt ${params.voucherNo}`,
      debitBaseMinor: sharedBankDebit,
      creditBaseMinor: 0n,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  if (unallocatedWht > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.CUSTOMER_WHT,
      description: `Customer WHT advance ${params.voucherNo}`,
      debitBaseMinor: unallocatedWht,
      creditBaseMinor: 0n,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  if (sharedTillCashMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
      description: `${params.voucherNo} shared till liability`,
      debitBaseMinor: 0n,
      creditBaseMinor: sharedTillCashMinor,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  if (params.unallocatedMinor > 0n) {
    lines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `On-account customer credit ${params.voucherNo}`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.unallocatedMinor,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    });
  }

  return lines;
}
