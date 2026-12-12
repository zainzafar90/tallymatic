import { formatMinor, toMinor } from '@tezaccount/shared';

export function reconciliationAmounts(
  priorMinor: string,
  selected: Array<{ netMinor: string }>,
  statement: string,
  digits: number
) {
  const cleared = selected.reduce((sum, line) => sum + BigInt(line.netMinor), BigInt(priorMinor));
  const raw = statement.trim();
  const valid = /^-?\d+(?:\.\d{1,3})?$/.test(raw) && (raw.split('.')[1]?.length ?? 0) <= digits;
  const balance = valid ? toMinor(raw, digits) : null;

  return { cleared, balance, difference: balance === null ? null : balance - cleared };
}

export function reconciliationMoney(amount: bigint | null, prefix: string, digits: number) {
  if (amount === null) {
    return '—';
  }

  if (!digits) {
    return (prefix + ' ' + amount.toLocaleString('en-PK')).trim();
  }

  return formatMinor(amount, prefix.trim(), digits).trim();
}
