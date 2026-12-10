import type { JournalLineInput } from '@tezaccount/accounting-core';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import type { PlannedBillAllocation } from '../purchases/supplier-payment-plan.js';
import type { PlannedInvoiceAllocation } from '../tranches/tranche-plan.js';

export { applyContraDocumentUpdatesTx } from './contra-persistence.js';

export interface ContraClearingPair {
  fromUnitId: string;
  toUnitId: string;
  amountMinor: bigint;
}

export function computeContraClearingPairs(
  arPlans: PlannedInvoiceAllocation[],
  apPlans: PlannedBillAllocation[]
): ContraClearingPair[] {
  const netByUnit = new Map<string, bigint>();

  for (const plan of apPlans) {
    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor > 0n) {
        netByUnit.set(alloc.businessUnitId, (netByUnit.get(alloc.businessUnitId) ?? 0n) + alloc.allocatedMinor);
      }
    }
  }

  for (const plan of arPlans) {
    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor > 0n) {
        netByUnit.set(alloc.businessUnitId, (netByUnit.get(alloc.businessUnitId) ?? 0n) - alloc.allocatedMinor);
      }
    }
  }

  const debtors = [...netByUnit.entries()]
    .filter(([, net]) => net > 0n)
    .map(([unitId, amount]) => ({ unitId, rem: amount }));
  const creditors = [...netByUnit.entries()]
    .filter(([, net]) => net < 0n)
    .map(([unitId, amount]) => ({ unitId, rem: -amount }));
  const pairs: ContraClearingPair[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i];
    const c = creditors[j];

    if (!d || !c) {
      break;
    }

    const amt = d.rem <= c.rem ? d.rem : c.rem;

    if (amt > 0n) {
      pairs.push({ fromUnitId: d.unitId, toUnitId: c.unitId, amountMinor: amt });
      d.rem -= amt;
      c.rem -= amt;
    }

    if (d.rem === 0n) {
      i += 1;
    }

    if (c.rem === 0n) {
      j += 1;
    }
  }

  return pairs;
}

export function buildContraJournalLines(params: {
  voucherNo: string;
  contraDate: string;
  customerId: string;
  supplierId: string;
  arPlans: PlannedInvoiceAllocation[];
  apPlans: PlannedBillAllocation[];
  clearingPairs: ContraClearingPair[];
}): JournalLineInput[] {
  const settledIso = `${params.contraDate}T00:00:00.000Z`;
  const lines: JournalLineInput[] = [];

  for (const plan of params.apPlans) {
    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor > 0n) {
        lines.push({
          accountCode: NOMINAL_CODES.TRADE_CREDITORS,
          description: `${params.voucherNo} contra AP ${plan.bill.billNumber}`,
          debitBaseMinor: alloc.allocatedMinor,
          creditBaseMinor: 0n,
          businessUnitId: alloc.businessUnitId,
          partyType: 'supplier',
          partyId: params.supplierId,
          cashSettledAt: settledIso,
        });
      }
    }
  }

  for (const plan of params.arPlans) {
    for (const alloc of plan.allocation.allocations) {
      if (alloc.allocatedMinor > 0n) {
        lines.push({
          accountCode: NOMINAL_CODES.DEBTORS,
          description: `${params.voucherNo} contra AR ${plan.invoice.invoiceNumber}`,
          debitBaseMinor: 0n,
          creditBaseMinor: alloc.allocatedMinor,
          businessUnitId: alloc.businessUnitId,
          partyType: 'customer',
          partyId: params.customerId,
          cashSettledAt: settledIso,
        });
      }
    }
  }

  for (const pair of params.clearingPairs) {
    lines.push(
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.voucherNo} contra clearing due`,
        debitBaseMinor: 0n,
        creditBaseMinor: pair.amountMinor,
        businessUnitId: pair.fromUnitId,
        cashSettledAt: settledIso,
      },
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${params.voucherNo} contra clearing receivable`,
        debitBaseMinor: pair.amountMinor,
        creditBaseMinor: 0n,
        businessUnitId: pair.toUnitId,
        cashSettledAt: settledIso,
      }
    );
  }

  return lines;
}
