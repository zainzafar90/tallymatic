export function windowLedgerRows<T>(
  rows: T[],
  netByRow: bigint[],
  baseOpeningMinor: bigint,
  limit: number,
  offset: number
): { rows: T[]; openingMinor: bigint; closingMinor: bigint } {
  const end = Math.max(rows.length - Math.max(offset, 0), 0);
  const start = Math.max(end - Math.max(limit, 1), 0);
  const openingMinor = netByRow.slice(0, start).reduce((acc, n) => acc + n, baseOpeningMinor);
  const closingMinor = netByRow.slice(start, end).reduce((acc, n) => acc + n, openingMinor);

  return { rows: rows.slice(start, end), openingMinor, closingMinor };
}
