import { describe, expect, it } from 'vitest';
import { minorToDecimalString, toMinor } from '@tallymatic/shared';
import { applyLandedCostAllocation, consumeCostLayers, type CostLayer } from '../fifo.js';

describe('FIFO / FEFO Cost-Layer Valuation & Landed Cost Allocation', () => {
  it('reproduces Codex live Octal ADO 5 exact 5-layer FIFO split (140 + 100 + 40 + 20 + 40 = 340)', () => {
    // Reconstruct the 5 remaining receipt layers right before ADO 5 (total 19 units: 15 @ 20 + 4 @ 40)
    const layers: CostLayer[] = [
      { id: 'L1-OS', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-01', qtyIn: 10, qtyRemaining: 7, unitCostMinor: toMinor('20.00'), landedCostPerUnitMinor: 0n },
      { id: 'L2-VI1', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-02', qtyIn: 5, qtyRemaining: 5, unitCostMinor: toMinor('20.00'), landedCostPerUnitMinor: 0n },
      { id: 'L3-ADI1', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-03', qtyIn: 2, qtyRemaining: 2, unitCostMinor: toMinor('20.00'), landedCostPerUnitMinor: 0n },
      { id: 'L4-VI3', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-04', qtyIn: 1, qtyRemaining: 1, unitCostMinor: toMinor('20.00'), landedCostPerUnitMinor: 0n },
      { id: 'L5-ADI3', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-05', qtyIn: 4, qtyRemaining: 4, unitCostMinor: toMinor('40.00'), landedCostPerUnitMinor: 0n },
    ];

    const res = consumeCostLayers(layers, 16, 'fifo');
    expect(res.splits.map((s) => minorToDecimalString(s.totalCostMinor))).toEqual([
      '140.00',
      '100.00',
      '40.00',
      '20.00',
      '40.00',
    ]);
    expect(minorToDecimalString(res.totalCostMinor)).toBe('340.00');

    const closingValue = res.updatedLayers.reduce(
      (sum, l) => sum + BigInt(l.qtyRemaining) * l.unitCostMinor,
      0n
    );
    expect(minorToDecimalString(closingValue)).toBe('120.00'); // 3 units left @ 40.00
  });

  it('picks earliest-expiring lot first in FEFO mode', () => {
    const layers: CostLayer[] = [
      { id: 'L-newer-longer', productId: 'P1', warehouseId: 'W1', lotId: 'LOT-LONG', layerDate: '2026-10-01', supplierWarrantyUntil: '2027-06-01', qtyIn: 5, qtyRemaining: 5, unitCostMinor: toMinor('1000.00'), landedCostPerUnitMinor: 0n },
      { id: 'L-sooner-exp', productId: 'P1', warehouseId: 'W1', lotId: 'LOT-SOON', layerDate: '2026-11-01', supplierWarrantyUntil: '2026-12-15', qtyIn: 5, qtyRemaining: 5, unitCostMinor: toMinor('1100.00'), landedCostPerUnitMinor: 0n },
    ];

    const res = consumeCostLayers(layers, 2, 'fefo');
    expect(res.splits[0]!.lotId).toBe('LOT-SOON');
    expect(minorToDecimalString(res.totalCostMinor)).toBe('2200.00');
  });

  it('splits Landed Cost proportionally between remaining Stock and already-sold COGS catch-up', () => {
    const layers: CostLayer[] = [
      // Received 10 units @ 1000, 4 already sold (6 remaining)
      { id: 'L1', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-01', qtyIn: 10, qtyRemaining: 6, unitCostMinor: toMinor('1000.00'), landedCostPerUnitMinor: 0n },
    ];

    const lc = applyLandedCostAllocation(layers, toMinor('1000.00'), 'by_value');
    expect(minorToDecimalString(lc.totalCapitalizedMinor)).toBe('600.00');
    expect(minorToDecimalString(lc.totalCogsCatchupMinor)).toBe('400.00');
  });
});
