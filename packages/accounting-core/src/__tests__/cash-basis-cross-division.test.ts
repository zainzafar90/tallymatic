import { describe, expect, it } from 'vitest';
import { applySettledCashLines } from '../cash-basis-scaler.js';
import type { JournalLineInput } from '../journal.js';

function line(accountCode: string, dr: bigint, cr: bigint, businessUnitId: string): JournalLineInput {
  return { accountCode, debitBaseMinor: dr, creditBaseMinor: cr, businessUnitId };
}

describe('cash-basis scaler with cross-division stock line', () => {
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
});
