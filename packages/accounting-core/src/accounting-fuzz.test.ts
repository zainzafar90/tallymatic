import { describe, expect, it } from 'vitest';
import {
  allocateTranche,
  buildMonthlyCrosstab,
  computeAgingBuckets,
  computeDocumentLinePricing,
  computeTrialBalance,
  validateAndBuildJournalEntry,
  type JournalEntryRecord,
  type LedgerAccount,
} from './index.js';

function mulberry32(seed: number) {
  let a = seed;

  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Accounting Core Property & Fuzz Suite', () => {
  it('matches Octal verified customer vs item discount pricing proof', () => {
    const itemOnly = computeDocumentLinePricing({ qty: 1, unitPriceMinor: 10000n, itemDiscountBps: 700, customerDiscountBps: 0, taxBps: 1800 });
    expect(itemOnly.discountSource).toBe('item');
    expect(itemOnly.lineTotalMinor).toBe(10974n);

    const custHigher = computeDocumentLinePricing({ qty: 1, unitPriceMinor: 10000n, itemDiscountBps: 700, customerDiscountBps: 1200, taxBps: 1800 });
    expect(custHigher.discountSource).toBe('customer');
    expect(custHigher.lineTotalMinor).toBe(10384n);

    const custLower = computeDocumentLinePricing({ qty: 1, unitPriceMinor: 10000n, itemDiscountBps: 700, customerDiscountBps: 300, taxBps: 1800 });
    expect(custLower.discountSource).toBe('customer');
    expect(custLower.lineTotalMinor).toBe(11446n);
  });

  it('fuzz-tests 300 randomized aging invoices preserving exact total conservation', () => {
    const rand = mulberry32(4041);
    const items = Array.from({ length: 300 }, () => {
      const month = String(Math.floor(rand() * 12) + 1).padStart(2, '0');
      const day = String(Math.floor(rand() * 28) + 1).padStart(2, '0');
      const year = rand() > 0.35 ? 2026 : 2025;

      return { dueDate: `${year}-${month}-${day}`, balanceMinor: BigInt(Math.floor(rand() * 500_000)) + 1n };
    });

    const buckets = computeAgingBuckets(items, '2026-12-06');
    const sum =
      buckets.currentMinor +
      buckets.d1To30Minor +
      buckets.d31To60Minor +
      buckets.d61To90Minor +
      buckets.d90PlusMinor;
    const rawTotal = items.reduce((acc, i) => acc + i.balanceMinor, 0n);
    expect(sum).toBe(buckets.totalMinor);
    expect(buckets.totalMinor).toBe(rawTotal);
  });

  it('fuzz-tests 250 randomized 12-month analytical crosstab points preserving annual totals', () => {
    const rand = mulberry32(4042);
    const groups = ['CUST-A', 'CUST-B', 'CUST-C', 'CUST-D', 'CUST-E'];
    const points = Array.from({ length: 250 }, () => {
      const groupKey = groups[Math.floor(rand() * groups.length)] ?? 'CUST-A';
      const month = String(Math.floor(rand() * 12) + 1).padStart(2, '0');
      const day = String(Math.floor(rand() * 28) + 1).padStart(2, '0');

      return {
        date: `2026-${month}-${day}`,
        groupKey,
        groupLabel: `Party ${groupKey}`,
        measureOneMinor: BigInt(Math.floor(rand() * 100_000) + 100),
        measureTwoMinor: BigInt(Math.floor(rand() * 50_000)),
      };
    });

    const rows = buildMonthlyCrosstab(points, 2026);
    const grandOne = rows.reduce((a, r) => a + r.annualOneMinor, 0n);
    const grandTwo = rows.reduce((a, r) => a + r.annualTwoMinor, 0n);
    expect(grandOne).toBe(points.reduce((a, p) => a + p.measureOneMinor, 0n));
    expect(grandTwo).toBe(points.reduce((a, p) => a + p.measureTwoMinor, 0n));

    for (const row of rows) {
      expect(row.monthsOneMinor.reduce((a, v) => a + v, 0n)).toBe(row.annualOneMinor);
      expect(row.monthsTwoMinor.reduce((a, v) => a + v, 0n)).toBe(row.annualTwoMinor);
    }
  });

  it('fuzz-tests 200 randomized double-entry sales + tranche receipt cycles keeping TB balanced', () => {
    const rand = mulberry32(4043);
    const catalog = new Map<string, LedgerAccount>([
      ['230201', { code: '230201', name: 'Debtors', category: 'asset' }],
      ['230901', { code: '230901', name: 'Cash', category: 'asset' }],
      ['410101', { code: '410101', name: 'Sales', category: 'income' }],
      ['120301', { code: '120301', name: 'GST', category: 'liability' }],
    ]);
    const entries: JournalEntryRecord[] = [];

    for (let i = 0; i < 200; i++) {
      const unitA = BigInt(Math.floor(rand() * 40_000) + 500);
      const unitB = BigInt(Math.floor(rand() * 30_000) + 500);
      const tax = (unitA + unitB) / 10n;
      const total = unitA + unitB + tax;
      const invLines = [
        { accountCode: '230201', debitBaseMinor: total, creditBaseMinor: 0n },
        { accountCode: '410101', debitBaseMinor: 0n, creditBaseMinor: unitA + unitB },
        { accountCode: '120301', debitBaseMinor: 0n, creditBaseMinor: tax },
      ];
      entries.push(
        validateAndBuildJournalEntry({
          id: `si-${i}`,
          organizationId: 'org-fuzz',
          voucherType: 'SI',
          voucherNo: `SI-${i}`,
          entryDate: '2026-12-06',
          lines: invLines,
        })
      );

      const pay = BigInt(Math.floor(rand() * Number(total - 1n)) + 1);
      const alloc = allocateTranche(
        [
          { businessUnitId: 'u1', businessUnitName: 'Unit 1', priorityRank: 1, originalAmountMinor: unitA + tax, creditedAmountMinor: 0n, paidAmountMinor: 0n, remainingAmountMinor: unitA + tax },
          { businessUnitId: 'u2', businessUnitName: 'Unit 2', priorityRank: 2, originalAmountMinor: unitB, creditedAmountMinor: 0n, paidAmountMinor: 0n, remainingAmountMinor: unitB },
        ],
        pay,
        i % 2 === 0 ? 'pro_rata' : 'priority_waterfall'
      );
      expect(alloc.appliedMinor).toBe(pay);
      const rcptLines = [
        { accountCode: '230901', debitBaseMinor: pay, creditBaseMinor: 0n, cashSettledAt: '2026-12-06T00:00:00.000Z' },
        { accountCode: '230201', debitBaseMinor: 0n, creditBaseMinor: pay },
      ];
      entries.push(
        validateAndBuildJournalEntry({
          id: `sr-${i}`,
          organizationId: 'org-fuzz',
          voucherType: 'SR',
          voucherNo: `SR-${i}`,
          entryDate: '2026-12-06',
          lines: rcptLines,
        })
      );
    }

    const tb = computeTrialBalance(entries, catalog);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totalClosingDebitMinor).toBe(tb.totalClosingCreditMinor);
  });
});
