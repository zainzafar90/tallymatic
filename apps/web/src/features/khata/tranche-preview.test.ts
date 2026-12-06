import { describe, expect, it } from 'vitest';
import type { InvoiceView } from './khata.types';
import { previewTrancheSplit } from './tranche-preview';

function makeCombinedInvoice(): InvoiceView {
  return {
    id: 'inv-1',
    invoiceNumber: 'SI-0001',
    invoiceDate: '2026-12-03',
    dueDate: '2026-12-18',
    total: 15000,
    paid: 0,
    credited: 0,
    balanceDue: 15000,
    status: 'approved',
    fiscalStatus: 'disabled',
    lines: [],
    unitSlices: [
      { businessUnitId: 'u-panels', businessUnitName: 'Panels', priorityRank: 3, original: 8000, credited: 0, paid: 0, remaining: 8000 },
      { businessUnitId: 'u-bat', businessUnitName: 'Batteries', priorityRank: 2, original: 5000, credited: 0, paid: 0, remaining: 5000 },
      { businessUnitId: 'u-acc', businessUnitName: 'Accessories', priorityRank: 1, original: 2000, credited: 0, paid: 0, remaining: 2000 },
    ],
  };
}

describe('previewTrancheSplit', () => {
  it('distributes 5,000 Pro-Rata to exact paisa matching backend allocator', () => {
    const rows = previewTrancheSplit(makeCombinedInvoice(), 5000, 'pro_rata', {});
    const byId = new Map(rows.map((row) => [row.unitId, row]));
    expect(byId.get('u-panels')?.allocated).toBe(2666.67);
    expect(byId.get('u-bat')?.allocated).toBe(1666.67);
    expect(byId.get('u-acc')?.allocated).toBe(666.66);
    expect(rows.reduce((sum, row) => sum + row.allocated, 0)).toBeCloseTo(5000, 2);
  });

  it('clears divisions sequentially by priorityRank in priority_waterfall mode', () => {
    const rows = previewTrancheSplit(makeCombinedInvoice(), 5000, 'priority_waterfall', {});
    const byId = new Map(rows.map((row) => [row.unitId, row]));
    expect(byId.get('u-acc')?.allocated).toBe(2000);
    expect(byId.get('u-bat')?.allocated).toBe(3000);
    expect(byId.get('u-panels')?.allocated).toBe(0);
  });
});
