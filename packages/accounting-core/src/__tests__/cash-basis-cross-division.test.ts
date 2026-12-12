import { describe, expect, it } from 'vitest';
import { applySettledCashLines } from '../cash-basis-scaler.js';
import type { JournalLineInput } from '../journal.js';

function line(accountCode: string, dr: bigint, cr: bigint, businessUnitId: string): JournalLineInput {
  return { accountCode, debitBaseMinor: dr, creditBaseMinor: cr, businessUnitId };
}

describe('cash-basis scaler with cross-division stock line', () => {
  it('attributes half-pennies once and reverses only previously recognized amounts', () => {
    const lines = [
      line('230201', 10000n, 0n, 'div-a'), line('410101', 0n, 10000n, 'div-a'),
      line('510205', 6001n, 0n, 'div-a'), line('230101', 0n, 6001n, 'div-a'),
    ];
    const link = { journalEntryId: 'journal', totalMinor: 10000n, settledMinor: 5000n };
    const cost = (opening: bigint, closing: bigint) => {
      const totals = new Map<string, { dr: bigint; cr: bigint }>();

      applySettledCashLines(lines, {
        ...link, settledMinor: closing, opening: { ...link, settledMinor: opening },
      }, totals);

      expect([...totals.values()].reduce((sum, value) => sum + value.dr - value.cr, 0n)).toBe(0n);

      return totals.get('510205');
    };

    expect(cost(0n, 5000n)).toEqual({ dr: 3001n, cr: 0n });
    expect(cost(5000n, 10000n)).toEqual({ dr: 3000n, cr: 0n });
    expect(cost(5000n, 5000n)).toBeUndefined();
    expect(cost(5000n, 0n)).toEqual({ dr: 0n, cr: 3001n });
  });

  it('never reports more cash revenue than settled receipts', () => {
    const lines = [
      line('230201', 100_000n, 0n, 'div-a'),
      line('410101', 0n, 100_000n, 'div-a'),
      line('510201', 60_000n, 0n, 'div-a'),
      line('230101', 0n, 60_000n, 'div-b'),
    ];
    const totals = new Map<string, { dr: bigint; cr: bigint }>();

    applySettledCashLines(lines, { journalEntryId: 'je-1', settledMinor: 40_000n, totalMinor: 100_000n }, totals);

    expect(totals.get('410101')?.cr).toBe(40_000n);
    expect(totals.get('510201')?.dr).toBe(24_000n);
    expect(totals.get('230101')?.cr).toBe(24_000n);
  });

  it('scales each side by its own ratio for a single-division view', () => {
    const lines = [line('410101', 0n, 100_000n, 'div-a'), line('510201', 60_000n, 0n, 'div-a')];
    const totals = new Map<string, { dr: bigint; cr: bigint }>();

    applySettledCashLines(lines, { journalEntryId: 'je-1', settledMinor: 50_000n, totalMinor: 100_000n }, totals);

    expect(totals.get('410101')?.cr).toBe(50_000n);
    expect(totals.get('510201')?.dr).toBe(30_000n);
  });

  it('keeps the company entry balanced when division A is settled and B is unpaid', () => {
    const lines = [
      line('230201', 100n, 0n, 'div-a'),
      line('410101', 0n, 100n, 'div-a'),
      line('510201', 60n, 0n, 'div-a'),
      line('230101', 0n, 60n, 'div-b'),
    ];
    const totals = new Map<string, { dr: bigint; cr: bigint }>();

    applySettledCashLines(
      lines,
      {
        journalEntryId: 'je-1',
        settledMinor: 100n,
        totalMinor: 200n,
        byBusinessUnit: {
          'div-a': { settledMinor: 100n, totalMinor: 100n },
          'div-b': { settledMinor: 0n, totalMinor: 60n },
        },
      },
      totals
    );

    const dr = [...totals.values()].reduce((acc, t) => acc + t.dr, 0n);
    const cr = [...totals.values()].reduce((acc, t) => acc + t.cr, 0n);

    expect(dr).toBe(cr);
    expect(totals.get('410101')?.cr ?? 0n).toBeLessThanOrEqual(100n);
  });

  it('scales quarantine sales return stock/COGS (230102/510205) independently from revenue/GST', () => {
    const lines = [
      line('410102', 999n, 0n, 'div-a'),
      line('120301', 101n, 0n, 'div-a'),
      line('230201', 0n, 1100n, 'div-a'),
      line('230102', 601n, 0n, 'div-a'),
      line('510205', 0n, 601n, 'div-a'),
    ];
    const totals = new Map<string, { dr: bigint; cr: bigint }>();

    applySettledCashLines(lines, { journalEntryId: 'sc-quar-1', settledMinor: 550n, totalMinor: 1100n }, totals);

    expect((totals.get('410102')?.dr ?? 0n) + (totals.get('120301')?.dr ?? 0n)).toBe(550n);
    expect(totals.get('230201')?.cr).toBe(550n);
    expect(totals.get('230102')?.dr).toBe(301n);
    expect(totals.get('510205')?.cr).toBe(301n);
  });
});
