interface Movement {
  id: string;
  amount: bigint;
  posted: string | null;
  reversed: string | null;
}

/* Walk backward across closing balances. */
export function reservedAmounts(asOf: string, rows: Movement[]) {
  const deltas = new Map<string, Map<string, bigint>>();

  for (const row of rows) {
    const days = deltas.get(row.id) ?? new Map<string, bigint>();
    const amount = row.amount;

    if (row.reversed && row.reversed > asOf) {
      days.set(row.reversed, (days.get(row.reversed) ?? 0n) + amount);
    }

    if (row.posted && row.posted > asOf) {
      days.set(row.posted, (days.get(row.posted) ?? 0n) - amount);
    }

    deltas.set(row.id, days);
  }

  const reserved = new Map<string, bigint>();

  for (const [id, days] of deltas) {
    let running = 0n;

    for (const date of [...days.keys()].sort().reverse()) {
      running += days.get(date) ?? 0n;

      if (running > (reserved.get(id) ?? 0n)) {
        reserved.set(id, running);
      }
    }
  }

  return reserved;
}
