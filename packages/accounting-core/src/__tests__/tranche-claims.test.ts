import { describe, expect, it } from 'vitest';
import { minorToDecimalString, toMinor } from '@tallymatic/shared';
import {
  allocateLumpSumAcrossInvoices,
  allocateTranche,
  type DivisionSlice,
} from '../tranche-allocator.js';
import { applyClaimCreditToSlices } from '../claim-slice-adjuster.js';

function makeInitialSlices(): DivisionSlice[] {
  return [
    {
      businessUnitId: 'unit-panels',
      businessUnitName: 'Panels',
      priorityRank: 3,
      originalAmountMinor: toMinor('8000.00'),
      creditedAmountMinor: 0n,
      paidAmountMinor: 0n,
      remainingAmountMinor: toMinor('8000.00'),
    },
    {
      businessUnitId: 'unit-batteries',
      businessUnitName: 'Batteries',
      priorityRank: 2,
      originalAmountMinor: toMinor('5000.00'),
      creditedAmountMinor: 0n,
      paidAmountMinor: 0n,
      remainingAmountMinor: toMinor('5000.00'),
    },
    {
      businessUnitId: 'unit-accessories',
      businessUnitName: 'Accessories',
      priorityRank: 1,
      originalAmountMinor: toMinor('2000.00'),
      creditedAmountMinor: 0n,
      paidAmountMinor: 0n,
      remainingAmountMinor: toMinor('2000.00'),
    },
  ];
}

describe('Differentiator #1 — Multi-Business-Unit Tranche Engine & Claims', () => {
  it('splits PKR 15k combined invoice across 5k -> 7k -> 3k Pro-Rata tranches with zero paisa drift', () => {
    const t1 = allocateTranche(makeInitialSlices(), toMinor('5000.00'), 'pro_rata');
    expect(t1.appliedMinor).toBe(toMinor('5000.00'));
    expect(t1.unallocatedSurplusMinor).toBe(0n);

    const t1Map = new Map(t1.allocations.map((a) => [a.businessUnitId, a.allocatedMinor]));
    expect(minorToDecimalString(t1Map.get('unit-panels')!)).toBe('2666.67');
    expect(minorToDecimalString(t1Map.get('unit-batteries')!)).toBe('1666.67');
    expect(minorToDecimalString(t1Map.get('unit-accessories')!)).toBe('666.66');

    const t2 = allocateTranche(t1.updatedSlices, toMinor('7000.00'), 'pro_rata');
    const t3 = allocateTranche(t2.updatedSlices, toMinor('3000.00'), 'pro_rata');

    const finalByUnit = new Map(t3.updatedSlices.map((s) => [s.businessUnitId, s]));
    expect(minorToDecimalString(finalByUnit.get('unit-panels')!.paidAmountMinor)).toBe('8000.00');
    expect(minorToDecimalString(finalByUnit.get('unit-batteries')!.paidAmountMinor)).toBe('5000.00');
    expect(minorToDecimalString(finalByUnit.get('unit-accessories')!.paidAmountMinor)).toBe('2000.00');
    expect(finalByUnit.get('unit-panels')!.remainingAmountMinor).toBe(0n);
    expect(finalByUnit.get('unit-batteries')!.remainingAmountMinor).toBe(0n);
    expect(finalByUnit.get('unit-accessories')!.remainingAmountMinor).toBe(0n);
  });

  it('supports Priority Waterfall (Accessories -> Batteries -> Panels)', () => {
    const t1 = allocateTranche(makeInitialSlices(), toMinor('5000.00'), 'priority_waterfall');
    const m1 = new Map(t1.allocations.map((a) => [a.businessUnitId, a.allocatedMinor]));
    expect(minorToDecimalString(m1.get('unit-accessories')!)).toBe('2000.00'); // Paid in full!
    expect(minorToDecimalString(m1.get('unit-batteries')!)).toBe('3000.00');
    expect(minorToDecimalString(m1.get('unit-panels')!)).toBe('0.00');

    const t2 = allocateTranche(t1.updatedSlices, toMinor('7000.00'), 'priority_waterfall');
    const m2 = new Map(t2.allocations.map((a) => [a.businessUnitId, a.allocatedMinor]));
    expect(minorToDecimalString(m2.get('unit-batteries')!)).toBe('2000.00'); // Paid in full!
    expect(minorToDecimalString(m2.get('unit-panels')!)).toBe('5000.00');
  });

  it('re-weights Pro-Rata accurately after a mid-installment Panel Claim (PKR 4,000)', () => {
    const t1 = allocateTranche(makeInitialSlices(), toMinor('5000.00'), 'pro_rata');
    const claimed = applyClaimCreditToSlices(t1.updatedSlices, 'unit-panels', toMinor('4000.00'));

    expect(claimed.surplusMinor).toBe(0n);
    expect(claimed.crossOffsets).toHaveLength(0);

    const byUnit = new Map(claimed.updatedSlices.map((s) => [s.businessUnitId, s]));
    expect(minorToDecimalString(byUnit.get('unit-panels')!.remainingAmountMinor)).toBe('1333.33');
    expect(minorToDecimalString(byUnit.get('unit-batteries')!.remainingAmountMinor)).toBe('3333.33');
    expect(minorToDecimalString(byUnit.get('unit-accessories')!.remainingAmountMinor)).toBe('1333.34');

    // Final PKR 6,000 clears all 3 remaining slices cleanly
    const finalPay = allocateTranche(claimed.updatedSlices, toMinor('6000.00'), 'pro_rata');
    for (const s of finalPay.updatedSlices) {
      expect(s.remainingAmountMinor).toBe(0n);
    }
  });

  it('handles late over-credit Panel Claim with automatic Inter-Division Clearing', () => {
    const t1 = allocateTranche(makeInitialSlices(), toMinor('5000.00'), 'pro_rata');
    const t2 = allocateTranche(t1.updatedSlices, toMinor('7000.00'), 'pro_rata');
    // Remaining before late claim: Panels 1600, Batteries 1000, Accessories 400 (Total 3000)

    const lateClaim = applyClaimCreditToSlices(
      t2.updatedSlices,
      'unit-panels',
      toMinor('4000.00'),
      'cross_offset_with_clearing'
    );

    expect(minorToDecimalString(lateClaim.directUnitCreditMinor)).toBe('1600.00');
    expect(minorToDecimalString(lateClaim.surplusMinor)).toBe('2400.00');
    expect(minorToDecimalString(lateClaim.customerCreditLeftoverMinor)).toBe('1000.00');

    // Panels owes Batteries 1000 and Accessories 400 — healthy divisions NEVER lose money!
    const clearingMap = new Map(lateClaim.crossOffsets.map((c) => [c.toBusinessUnitId, c.amountMinor]));
    expect(minorToDecimalString(clearingMap.get('unit-batteries')!)).toBe('1000.00');
    expect(minorToDecimalString(clearingMap.get('unit-accessories')!)).toBe('400.00');

    for (const s of lateClaim.updatedSlices) {
      expect(s.remainingAmountMinor).toBe(0n);
    }
  });

  it('settles lump-sum payments FIFO across multiple combined invoices', () => {
    const res = allocateLumpSumAcrossInvoices(
      [
        { invoiceId: 'INV-2', invoiceDate: '2026-12-05', slices: makeInitialSlices() },
        { invoiceId: 'INV-1', invoiceDate: '2026-12-01', slices: makeInitialSlices() },
      ],
      toMinor('20000.00'),
      'pro_rata'
    );
    expect(res.perInvoice[0]!.invoiceId).toBe('INV-1');
    expect(res.perInvoice[0]!.allocation.appliedMinor).toBe(toMinor('15000.00'));
    expect(res.perInvoice[1]!.invoiceId).toBe('INV-2');
    expect(res.perInvoice[1]!.allocation.appliedMinor).toBe(toMinor('5000.00'));
    expect(res.unallocatedCustomerAdvanceMinor).toBe(0n);
  });

  it('passes 500-case randomized Pro-Rata fuzz test with zero rounding drift', () => {
    let seed = 42;
    const rand = (max: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return (seed % max) + 1;
    };

    for (let trial = 0; trial < 500; trial++) {
      const unitCount = rand(5);
      let slices: DivisionSlice[] = Array.from({ length: unitCount }, (_, idx) => {
        const amt = BigInt(rand(500_000));
        return {
          businessUnitId: `u-${idx}`,
          priorityRank: idx + 1,
          originalAmountMinor: amt,
          creditedAmountMinor: 0n,
          paidAmountMinor: 0n,
          remainingAmountMinor: amt,
        };
      });

      const originalTotal = slices.reduce((s, x) => s + x.originalAmountMinor, 0n);
      let totalPaid = 0n;

      while (slices.some((s) => s.remainingAmountMinor > 0n)) {
        const rem = slices.reduce((s, x) => s + x.remainingAmountMinor, 0n);
        const pay = rem <= 100n ? rem : BigInt(rand(Number(rem)));
        const res = allocateTranche(slices, pay, 'pro_rata');
        const allocSum = res.allocations.reduce((s, a) => s + a.allocatedMinor, 0n);
        expect(allocSum).toBe(res.appliedMinor);
        totalPaid += allocSum;
        slices = res.updatedSlices;
      }
      expect(totalPaid).toBe(originalTotal);
    }
  });
});
