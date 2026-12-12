import { toMinor } from '@tezaccount/shared';

function amount(value: string) {
  if (!value) {
    return 0n;
  }

  return /^\d+(\.\d{1,2})?$/.test(value) ? toMinor(value) : null;
}

export function journalDraftTotals(lines: Array<{ debit: string; credit: string }>) {
  let totalDr = 0n;
  let totalCr = 0n;
  let valid = lines.length >= 2;

  for (const line of lines) {
    const debit = amount(line.debit);
    const credit = amount(line.credit);

    if (debit === null || credit === null || (debit > 0n) === (credit > 0n)) {
      valid = false;
    }

    totalDr += debit ?? 0n;
    totalCr += credit ?? 0n;
  }

  return { totalDr, totalCr, isBalanced: valid && totalDr === totalCr };
}
