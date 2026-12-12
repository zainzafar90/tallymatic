import { describe, expect, it } from 'vitest';
import { computeAssemblyCostBreakdown, explodeBomLeafComponents } from './bom-costing.js';
import { computeBudgetVariance } from './budget-variance.js';
import { computeSalesCommission, computeTargetAttainmentPct } from './commissions.js';
import { computeAssetDisposal, computeMonthlyDepreciation } from './fixed-assets.js';
import { computeLcSettlement } from './lc-settlement.js';
import { advanceRecurrenceDate, computeMissedScheduledDates } from './recurrence.js';
import { checkStatechart, fixedAssetMachine, lcMachine } from './state-machines/index.js';

describe('BOM, LC, Fixed Assets, Budgets, Commissions & Recurrence', () => {
  it('explodes multi-level BOM, rejects cycles, and splits abnormal wastage cleanly', () => {
    const map = new Map([
      [
        'bom-sub',
        { id: 'bom-sub', finishedProductId: 'p-sub', yieldQtyBase: 2, components: [{ productId: 'p-cell', qtyPerBatch: 4 }] },
      ],
      [
        'bom-root',
        {
          id: 'bom-root',
          finishedProductId: 'p-pack',
          yieldQtyBase: 1,
          components: [
            { productId: 'p-sub', qtyPerBatch: 1, subBomId: 'bom-sub' },
            { productId: 'p-case', qtyPerBatch: 1 },
          ],
        },
      ],
    ]);
    const leaf = explodeBomLeafComponents('bom-root', map, 5);

    expect(leaf).toEqual([
      { productId: 'p-cell', qtyBase: 10 },
      { productId: 'p-case', qtyBase: 5 },
    ]);

    const mismatched = new Map(map);
    const sub = map.get('bom-sub');

    if (!sub) {
      throw new Error('Missing sub-BOM');
    }

    mismatched.set('bom-sub', { ...sub, finishedProductId: 'p-wrong' });
    expect(() => explodeBomLeafComponents('bom-root', mismatched, 1)).toThrow(/selected component/);

    const cycleMap = new Map([
      ['a', { id: 'a', finishedProductId: 'p1', yieldQtyBase: 1, components: [{ productId: 'p2', qtyPerBatch: 1, subBomId: 'b' }] }],
      ['b', { id: 'b', finishedProductId: 'p2', yieldQtyBase: 1, components: [{ productId: 'p1', qtyPerBatch: 1, subBomId: 'a' }] }],
    ]);

    expect(() => explodeBomLeafComponents('a', cycleMap, 1)).toThrow(/Circular BOM/);

    const cost = computeAssemblyCostBreakdown({
      qtyProducedBase: 9,
      actualWastageQtyBase: 1,
      expectedWastageBps: 500,
      materialCostMinor: 100_000n,
      laborCostMinor: 15_000n,
      overheadCostMinor: 5_000n,
    });

    expect(cost.abnormalWastageLossMinor).toBe(5_000n);
    expect(cost.totalFinishedCostMinor).toBe(115_000n);
    expect(cost.totalFinishedCostMinor + cost.abnormalWastageLossMinor).toBe(120_000n);
  });

  it('rounds abnormal waste once and separates component waste from the output allowance', () => {
    const batch = { qtyProducedBase: 2, actualWastageQtyBase: 1, materialCostMinor: 60000n, laborCostMinor: 0n, overheadCostMinor: 0n };

    expect(computeAssemblyCostBreakdown(batch).abnormalWastageLossMinor).toBe(20000n);
    expect(computeAssemblyCostBreakdown({ ...batch, expectedWastageBps: 1000 }).abnormalWastageLossMinor).toBe(14000n);
    expect(computeAssemblyCostBreakdown({ ...batch, expectedWastageBps: 3334 }).abnormalWastageLossMinor).toBe(0n);
    expect(computeAssemblyCostBreakdown({ ...batch, materialCostMinor: 2n }).abnormalWastageLossMinor).toBe(1n);
  });

  it('computes LC settlement FX gain/loss and margin netting and passes BFS machine checks', () => {
    const res = computeLcSettlement({
      foreignAmountMinor: 1_000_000n,
      bookedBaseMinor: 278_000_000n,
      marginDepositMinor: 50_000_000n,
      settlementRate: 282.0,
      bankChargesMinor: 1_500_000n,
    });

    expect(res.settlementBaseMinor).toBe(282_000_000n);
    expect(res.fxLossMinor).toBe(4_000_000n);
    expect(res.netBankOutflowMinor).toBe(233_500_000n);
    expect(checkStatechart(lcMachine).ok).toBe(true);
    expect(checkStatechart(fixedAssetMachine).ok).toBe(true);
  });

  it('computes SLM and WDV depreciation with salvage floor and disposal gain/loss', () => {
    const slm = computeMonthlyDepreciation({
      costMinor: 1_200_000n,
      salvageMinor: 200_000n,
      usefulLifeMonths: 10,
      method: 'slm',
      accumulatedDepMinor: 950_000n,
    });

    expect(slm.depreciationMinor).toBe(50_000n);
    expect(slm.nbvAfterMinor).toBe(200_000n);
    expect(slm.becomesFullyDepreciated).toBe(true);

    const wdv = computeMonthlyDepreciation({
      costMinor: 1_200_000n,
      salvageMinor: 100_000n,
      usefulLifeMonths: 60,
      method: 'wdv',
      wdvRateBps: 2000,
      accumulatedDepMinor: 0n,
    });

    expect(wdv.depreciationMinor).toBe(20_000n);

    const disp = computeAssetDisposal({ costMinor: 1_200_000n, accumulatedDepMinor: 900_000n, proceedsMinor: 350_000n });

    expect(disp.netBookValueMinor).toBe(300_000n);
    expect(disp.gainMinor).toBe(50_000n);
  });

  it('computes budget variance, ex-tax/inc-tax commissions, and ordinal/missed recurrence schedules', () => {
    const bv = computeBudgetVariance([
      { accountCode: '410101', accountName: 'Sales', category: 'income', budgetMinor: 500_000n, actualMinor: 600_000n },
      { accountCode: '710101', accountName: 'Rent', category: 'expense', budgetMinor: 100_000n, actualMinor: 120_000n },
    ]);

    expect(bv.rows[0]?.favorable).toBe(true);
    expect(bv.rows[1]?.favorable).toBe(false);
    expect(bv.netActualProfitMinor).toBe(480_000n);

    const ex = computeSalesCommission({ subtotalMinor: 100_000n, discountMinor: 0n, taxMinor: 18_000n, taxBasis: 'ex_tax', commissionRateBps: 500 });
    const inc = computeSalesCommission({ subtotalMinor: 100_000n, discountMinor: 0n, taxMinor: 18_000n, taxBasis: 'inc_tax', commissionRateBps: 500 });

    expect(ex.commissionMinor).toBe(5_000n);
    expect(inc.commissionMinor).toBe(5_900n);
    expect(computeTargetAttainmentPct(75_000n, 100_000n)).toBe(75);

    expect(advanceRecurrenceDate('2026-01-31', { pattern: 'monthly', intervalCount: 1 })).toBe('2026-02-28');
    expect(advanceRecurrenceDate('2026-01-01', { pattern: 'ordinal', intervalCount: 1, ordinalWeek: -1, ordinalWeekday: 5 })).toBe('2026-02-27');
    expect(
      computeMissedScheduledDates({ nextRunDate: '2026-01-01', asOfDate: '2026-03-15', rule: { pattern: 'monthly', intervalCount: 1 } })
    ).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
  });
});
