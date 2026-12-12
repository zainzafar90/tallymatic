import { describe, expect, it } from 'vitest';
import { minorToDecimalString, mulQtyMinor, toMinor } from '@tezaccount/shared';
import { applyLandedCostAllocation, consumeCostLayers, type CostLayer } from '../fifo.js';

describe('FIFO / FEFO Cost-Layer Valuation & Landed Cost Allocation', () => {
  it('keeps the same fractional unit in purchase amounts and FIFO', () => {
    const qty = 300000000000.0004;
    const remainingCostMinor = mulQtyMinor(qty, 10000n);
    const layer = {
      id: 'large', productId: 'P', warehouseId: 'W', layerDate: '2026-01-01',
      qtyIn: qty, qtyRemaining: qty, remainingCostMinor, unitCostMinor: 10000n, landedCostPerUnitMinor: 0n,
    };

    expect(remainingCostMinor).toBe(3000000000000004n);
    expect(consumeCostLayers([layer], 0.0001).totalCostMinor).toBe(1n);
  });

  it('allocates freight using original extended costs when unit prices were rounded', () => {
    const layer = {
      productId: 'P', warehouseId: 'W', layerDate: '2026-01-01', originalCostMinor: 38500n, landedCostPerUnitMinor: 0n,
    };
    const result = applyLandedCostAllocation([
      { ...layer, id: 'A', qtyIn: 1000, qtyRemaining: 0, unitCostMinor: 39n },
      { ...layer, id: 'B', qtyIn: 10, qtyRemaining: 10, unitCostMinor: 3850n },
    ], 15500n);

    expect(result.totalCapitalizedMinor).toBe(7750n);
    expect(result.totalCogsCatchupMinor).toBe(7750n);
  });

  it('keeps reserved units and their exact share of carrying cost in the original layer', () => {
    const source = {
      id: 'L1', productId: 'P', warehouseId: 'W', layerDate: '2026-01-01', qtyIn: 3, qtyRemaining: 3,
      unitCostMinor: 3n, remainingCostMinor: 10n, landedCostPerUnitMinor: 0n, reservedQtyScaled: 20000n,
    };

    expect(() => consumeCostLayers([source], 1.0001)).toThrow(/Insufficient stock/);
    const sale = consumeCostLayers([source, { ...source, id: 'L2', reservedQtyScaled: 0n }], 2);

    expect(sale.splits.map(split => split.qtyConsumed)).toEqual([1, 1]);
    expect(sale.updatedLayers[0]).toMatchObject({ qtyRemaining: 2, remainingCostMinor: 7n });
  });

  it('reproduces Codex live Octal ADO 5 exact 5-layer FIFO split (140 + 100 + 40 + 20 + 40 = 340)', () => {
    /* Reconstruct 5 receipt layers right before ADO 5 */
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
    expect(minorToDecimalString(closingValue)).toBe('120.00');
  });

  it('picks earliest-expiring lot first in FEFO mode', () => {
    const layers: CostLayer[] = [
      { id: 'L-newer-longer', productId: 'P1', warehouseId: 'W1', lotId: 'LOT-LONG', layerDate: '2026-10-01', supplierWarrantyUntil: '2027-06-01', qtyIn: 5, qtyRemaining: 5, unitCostMinor: toMinor('1000.00'), landedCostPerUnitMinor: 0n },
      { id: 'L-sooner-exp', productId: 'P1', warehouseId: 'W1', lotId: 'LOT-SOON', layerDate: '2026-11-01', supplierWarrantyUntil: '2026-12-15', qtyIn: 5, qtyRemaining: 5, unitCostMinor: toMinor('1100.00'), landedCostPerUnitMinor: 0n },
    ];

    const res = consumeCostLayers(layers, 2, 'fefo');
    expect(res.splits[0]?.lotId).toBe('LOT-SOON');
    expect(minorToDecimalString(res.totalCostMinor)).toBe('2200.00');
  });

  it('splits Landed Cost proportionally between remaining Stock and already-sold COGS catch-up', () => {
    const layers: CostLayer[] = [
      /* 10 received at 1000, 4 already sold */
      { id: 'L1', productId: 'P1', warehouseId: 'W1', layerDate: '2026-12-01', qtyIn: 10, qtyRemaining: 6, unitCostMinor: toMinor('1000.00'), landedCostPerUnitMinor: 0n },
    ];

    const lc = applyLandedCostAllocation(layers, toMinor('1000.00'), 'by_value');
    expect(minorToDecimalString(lc.totalCapitalizedMinor)).toBe('600.00');
    expect(minorToDecimalString(lc.totalCogsCatchupMinor)).toBe('400.00');
  });
});
