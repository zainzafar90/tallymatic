import type { JournalEntryRecord } from '@tallymatic/accounting-core';
import { minorToNumber } from '@tallymatic/shared';

export type DashboardPeriod = 'week' | 'last_week' | 'month' | 'last_month' | 'q1' | 'q2' | 'q3' | 'q4' | 'fy' | 'all';

export function computeDashboardPeriodRange(
  todayIso: string,
  period: DashboardPeriod
): { fromDate?: string; toDate?: string } {
  if (period === 'all') {
    return {};
  }

  const year = Number(todayIso.slice(0, 4));
  const month = Number(todayIso.slice(5, 7));
  const fyStartYear = month >= 7 ? year : year - 1;

  if (period === 'week' || period === 'last_week') {
    const endDt = new Date(`${todayIso}T00:00:00Z`);

    if (period === 'last_week') {
      endDt.setUTCDate(endDt.getUTCDate() - 7);
    }

    const startDt = new Date(endDt.getTime());

    startDt.setUTCDate(startDt.getUTCDate() - 6);

    return { fromDate: startDt.toISOString().slice(0, 10), toDate: endDt.toISOString().slice(0, 10) };
  }

  if (period === 'month') {
    return { fromDate: `${todayIso.slice(0, 7)}-01`, toDate: todayIso };
  }

  if (period === 'last_month') {
    const startDt = new Date(Date.UTC(year, month - 2, 1));
    const endDt = new Date(Date.UTC(year, month - 1, 0));

    return { fromDate: startDt.toISOString().slice(0, 10), toDate: endDt.toISOString().slice(0, 10) };
  }

  const quarters: Record<string, { fromDate: string; toDate: string }> = {
    q1: { fromDate: `${fyStartYear}-07-01`, toDate: `${fyStartYear}-09-30` },
    q2: { fromDate: `${fyStartYear}-10-01`, toDate: `${fyStartYear}-12-31` },
    q3: { fromDate: `${fyStartYear + 1}-01-01`, toDate: `${fyStartYear + 1}-03-31` },
    q4: { fromDate: `${fyStartYear + 1}-04-01`, toDate: `${fyStartYear + 1}-06-30` },
  };

  return quarters[period] ?? { fromDate: `${fyStartYear}-07-01`, toDate: `${fyStartYear + 1}-06-30` };
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function buildMonthlyCashFlowSeries(params: {
  todayIso: string;
  monthsCount: number;
  entries: JournalEntryRecord[];
  bankAccountCodes: Set<string>;
  excludedEntryIds?: Set<string>;
}) {
  const count = Math.min(Math.max(params.monthsCount, 3), 24);
  const year = Number(params.todayIso.slice(0, 4));
  const month = Number(params.todayIso.slice(5, 7));
  const keys: string[] = [];

  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(year, month - 1 - i, 1));
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;

    keys.push(ym);
  }

  const map = new Map<string, { cashIn: bigint; cashOut: bigint }>(keys.map((k) => [k, { cashIn: 0n, cashOut: 0n }]));

  for (const entry of params.entries) {
    if (entry.status !== 'posted' || params.excludedEntryIds?.has(entry.id)) {
      continue;
    }

    const ym = entry.entryDate.slice(0, 7);
    const bucket = map.get(ym);

    if (!bucket) {
      continue;
    }

    let netBankDelta = 0n;

    for (const line of entry.lines) {
      if (!params.bankAccountCodes.has(line.accountCode)) {
        continue;
      }

      netBankDelta += line.debitBaseMinor - line.creditBaseMinor;
    }

    if (netBankDelta > 0n) {
      bucket.cashIn += netBankDelta;
    } else if (netBankDelta < 0n) {
      bucket.cashOut += -netBankDelta;
    }
  }

  return keys.map((ym) => {
    const b = map.get(ym) ?? { cashIn: 0n, cashOut: 0n };
    const mIdx = Number(ym.slice(5, 7)) - 1;

    return { month: ym, label: MONTH_SHORT[mIdx] ?? ym, cashIn: minorToNumber(b.cashIn), cashOut: minorToNumber(b.cashOut), net: minorToNumber(b.cashIn - b.cashOut) };
  });
}

export function buildAgingChartBreakdown(
  items: Array<{ dueDate: string; balanceMinor: bigint }>,
  todayIso: string
) {
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const buckets = [
    { key: 'future', label: 'Not Yet Due', count: 0, amountMinor: 0n },
    { key: 'current', label: 'Due Today', count: 0, amountMinor: 0n },
    { key: 'd1_7', label: '1–7 Days', count: 0, amountMinor: 0n },
    { key: 'd8_14', label: '8–14 Days', count: 0, amountMinor: 0n },
    { key: 'd15_21', label: '15–21 Days', count: 0, amountMinor: 0n },
    { key: 'd22_28', label: '22–28 Days', count: 0, amountMinor: 0n },
    { key: 'older', label: 'Older (>28d)', count: 0, amountMinor: 0n },
  ];

  for (const item of items) {
    if (item.balanceMinor <= 0n) {
      continue;
    }

    const dueMs = Date.parse(`${item.dueDate}T00:00:00Z`);
    const daysOverdue = Math.floor((todayMs - dueMs) / 86_400_000);
    let idx = 1;

    if (daysOverdue < 0) {
      idx = 0;
    } else if (daysOverdue > 28) {
      idx = 6;
    } else if (daysOverdue >= 22) {
      idx = 5;
    } else if (daysOverdue >= 15) {
      idx = 4;
    } else if (daysOverdue >= 8) {
      idx = 3;
    } else if (daysOverdue >= 1) {
      idx = 2;
    }

    const target = buckets[idx];

    if (target) {
      target.count += 1;
      target.amountMinor += item.balanceMinor;
    }
  }

  return buckets.map((b) => ({ key: b.key, label: b.label, count: b.count, amount: minorToNumber(b.amountMinor) }));
}

export function computeStockHealthSummary(
  productsList: Array<{ id: string; productType: string; lowStockThreshold: number | string }>,
  qtyByProd: Map<string, number>
) {
  let inStock = 0;
  let lowStock = 0;
  let outOfStock = 0;
  let oversold = 0;
  const stockProds = productsList.filter((p) => p.productType === 'stock');

  for (const prod of stockProds) {
    const qty = qtyByProd.get(prod.id) ?? 0;
    const threshold = Number(prod.lowStockThreshold);

    if (qty < 0) {
      oversold += 1;
    } else if (qty === 0) {
      outOfStock += 1;
    } else if (qty <= threshold) {
      lowStock += 1;
    } else {
      inStock += 1;
    }
  }

  return { inStock, lowStock, outOfStock, oversold, totalSkus: stockProds.length };
}

export function aggregateTopParties(
  docs: Array<{ partyId: string; balanceMinor: bigint }>,
  nameById: Map<string, string>,
  limit: number
) {
  const totals = new Map<string, { balance: bigint; count: number }>();

  for (const d of docs) {
    if (d.balanceMinor <= 0n) {
      continue;
    }

    const cur = totals.get(d.partyId) ?? { balance: 0n, count: 0 };

    cur.balance += d.balanceMinor;
    cur.count += 1;
    totals.set(d.partyId, cur);
  }

  return [...totals.entries()]
    .sort((a, b) => (b[1].balance > a[1].balance ? 1 : Number(b[1].balance < a[1].balance) * -1))
    .slice(0, limit)
    .map(([partyId, agg]) => ({ partyId, name: nameById.get(partyId) ?? 'Party', openCount: agg.count, balanceDue: minorToNumber(agg.balance) }));
}
