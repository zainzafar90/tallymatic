import type { MinorUnits } from '@tezaccount/shared';
import type { JournalLineInput } from './journal.js';

export interface UnitCashSettlementRatio {
  settledMinor: MinorUnits;
  totalMinor: MinorUnits;
}

export interface CashBasisSettlementLink {
  journalEntryId: string;
  settledMinor: MinorUnits;
  totalMinor: MinorUnits;
  byBusinessUnit?: Record<string, UnitCashSettlementRatio>;
}

const INVENTORY_COGS_CODES = new Set(['510205', '230101', '230102']);

export function addAccountTotals(
  totals: Map<string, { dr: MinorUnits; cr: MinorUnits }>,
  code: string,
  dr: MinorUnits,
  cr: MinorUnits
): void {
  if (dr === 0n && cr === 0n) {
    return;
  }

  const current = totals.get(code) ?? { dr: 0n, cr: 0n };

  current.dr += dr;
  current.cr += cr;
  totals.set(code, current);
}

function scaleSideBalanced(amounts: MinorUnits[], targetSum: MinorUnits, sideTotal: MinorUnits): MinorUnits[] {
  if (sideTotal <= 0n || targetSum <= 0n) {
    return amounts.map(() => 0n);
  }

  const rows = amounts.map((amount, index) => {
    const num = amount * targetSum;

    return { index, share: num / sideTotal, rem: num % sideTotal };
  });
  let sum = rows.reduce((acc, row) => acc + row.share, 0n);
  let left = targetSum - sum;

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

    row.share += 1n;
    left -= 1n;
    sum += 1n;
  }

  const out: MinorUnits[] = new Array<MinorUnits>(amounts.length).fill(0n);

  for (const row of rows) {
    out[row.index] = row.share;
  }

  return out;
}

function scaleBalancedSubset(
  subset: JournalLineInput[],
  settledMinor: MinorUnits,
  totalMinor: MinorUnits,
  totals: Map<string, { dr: MinorUnits; cr: MinorUnits }>
): void {
  if (subset.length === 0 || totalMinor <= 0n || settledMinor <= 0n) {
    return;
  }

  const entryDr = subset.reduce((acc, line) => acc + line.debitBaseMinor, 0n);
  const entryCr = subset.reduce((acc, line) => acc + line.creditBaseMinor, 0n);

  if (entryDr <= 0n && entryCr <= 0n) {
    return;
  }

  const capped = settledMinor > totalMinor ? totalMinor : settledMinor;
  const targetDr = (entryDr * capped + totalMinor / 2n) / totalMinor;
  const targetCr = (entryCr * capped + totalMinor / 2n) / totalMinor;
  const scaledDr = scaleSideBalanced(subset.map((line) => line.debitBaseMinor), targetDr, entryDr);
  const scaledCr = scaleSideBalanced(subset.map((line) => line.creditBaseMinor), targetCr, entryCr);

  for (let index = 0; index < subset.length; index += 1) {
    const line = subset[index];

    if (!line) {
      continue;
    }

    addAccountTotals(totals, line.accountCode, scaledDr[index] ?? 0n, scaledCr[index] ?? 0n);
  }
}

function isBalanced(subset: JournalLineInput[]): boolean {
  return (
    subset.reduce((acc, line) => acc + line.debitBaseMinor, 0n) ===
    subset.reduce((acc, line) => acc + line.creditBaseMinor, 0n)
  );
}

export function applySettledCashLines(
  lines: JournalLineInput[],
  settlement: CashBasisSettlementLink,
  totals: Map<string, { dr: MinorUnits; cr: MinorUnits }>,
  businessUnitId?: string,
  projectId?: string
): void {
  const scoped = lines.filter((line) => {
    if (businessUnitId && line.businessUnitId !== businessUnitId) {
      return false;
    }

    if (projectId && line.projectId !== projectId) {
      return false;
    }

    return true;
  });

  if (scoped.length === 0) {
    return;
  }

  const byUnit = new Map<string, JournalLineInput[]>();

  for (const line of scoped) {
    const key = line.businessUnitId ?? '__shared__';
    const list = byUnit.get(key) ?? [];

    list.push(line);
    byUnit.set(key, list);
  }

  if (byUnit.size > 1 && isBalanced(scoped) && [...byUnit.values()].some((subset) => !isBalanced(subset))) {
    scaleBalancedSubset(scoped, settlement.settledMinor, settlement.totalMinor, totals);

    return;
  }

  for (const [unitKey, unitLines] of byUnit.entries()) {
    const ratio =
      settlement.byBusinessUnit && unitKey in settlement.byBusinessUnit
        ? settlement.byBusinessUnit[unitKey]
        : { settledMinor: settlement.settledMinor, totalMinor: settlement.totalMinor };

    if (!ratio || ratio.totalMinor <= 0n || ratio.settledMinor <= 0n) {
      continue;
    }

    /* Scale revenue/AR and COGS/stock blocks independently to prevent cross-block penny drift */
    const revenueLines = unitLines.filter((line) => !INVENTORY_COGS_CODES.has(line.accountCode));
    const cogsLines = unitLines.filter((line) => INVENTORY_COGS_CODES.has(line.accountCode));
    const revDr = revenueLines.reduce((acc, line) => acc + line.debitBaseMinor, 0n);
    const revCr = revenueLines.reduce((acc, line) => acc + line.creditBaseMinor, 0n);
    const cogsDr = cogsLines.reduce((acc, line) => acc + line.debitBaseMinor, 0n);
    const cogsCr = cogsLines.reduce((acc, line) => acc + line.creditBaseMinor, 0n);

    if (revDr === revCr && cogsDr === cogsCr) {
      scaleBalancedSubset(revenueLines, ratio.settledMinor, ratio.totalMinor, totals);
      scaleBalancedSubset(cogsLines, ratio.settledMinor, ratio.totalMinor, totals);
    } else {
      scaleBalancedSubset(unitLines, ratio.settledMinor, ratio.totalMinor, totals);
    }
  }
}
