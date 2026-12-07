import { allocateWhtShares } from './tranche-journal.js';

export interface ReceiptCashSource {
  id: string;
  status: string;
  whtAmountMinor: bigint;
}

export interface AllocationCashSource {
  id: string;
  settlementId: string;
  businessUnitId: string;
  allocatedAmountMinor: bigint;
  cashAmountMinor: bigint | null;
  createdAt: Date;
}

export function computeDivisionCashCollectedMap(
  receipts: ReceiptCashSource[],
  allocations: AllocationCashSource[]
): Map<string, bigint> {
  const activeRcpById = new Map(receipts.filter((r) => r.status !== 'voided').map((r) => [r.id, r]));
  const allocsByRcp = new Map<string, AllocationCashSource[]>();

  for (const alloc of allocations) {
    if (!activeRcpById.has(alloc.settlementId)) {
      continue;
    }

    const list = allocsByRcp.get(alloc.settlementId) ?? [];

    list.push(alloc);
    allocsByRcp.set(alloc.settlementId, list);
  }

  const cashByUnit = new Map<string, bigint>();

  for (const [receiptId, group] of allocsByRcp.entries()) {
    const receipt = activeRcpById.get(receiptId);

    if (!receipt) {
      continue;
    }

    const allStored = group.every((a) => a.cashAmountMinor !== null && a.cashAmountMinor !== undefined);

    if (allStored) {
      for (const alloc of group) {
        const cash = alloc.cashAmountMinor ?? 0n;

        cashByUnit.set(alloc.businessUnitId, (cashByUnit.get(alloc.businessUnitId) ?? 0n) + cash);
      }

      continue;
    }

    group.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    const whtShares = allocateWhtShares(
      group.map((a) => a.allocatedAmountMinor),
      receipt.whtAmountMinor
    );

    for (let i = 0; i < group.length; i++) {
      const alloc = group[i];

      if (!alloc) {
        continue;
      }

      const unitCash = alloc.cashAmountMinor ?? alloc.allocatedAmountMinor - (whtShares[i] ?? 0n);

      cashByUnit.set(alloc.businessUnitId, (cashByUnit.get(alloc.businessUnitId) ?? 0n) + unitCash);
    }
  }

  return cashByUnit;
}
