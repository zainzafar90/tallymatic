import { describe, expect, it } from 'vitest';
import type { InvoiceView } from './khata.types';
import { previewMultiInvoiceTranche, previewTrancheSplit } from './tranche-preview';

function makeCombinedInvoice(id = 'inv-1', date = '2026-12-03'): InvoiceView {
  return {
    id,
    invoiceNumber: 'SI-0001',
    invoiceDate: date,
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

describe('previewTrancheSplit (shared accounting-core bigint allocator)', () => {
  it('matches server Pro-Rata paisa tie-breaking by priorityRank (Accessories=1, Batteries=2, Panels=3)', () => {
    const rows = previewTrancheSplit(makeCombinedInvoice(), '5000.00', 'pro_rata', {});
    const byId = new Map(rows.map((row) => [row.unitId, row]));

    expect(byId.get('u-panels')?.allocated).toBe(2666.66);
    expect(byId.get('u-bat')?.allocated).toBe(1666.67);
    expect(byId.get('u-acc')?.allocated).toBe(666.67);
    expect(rows.reduce((sum, row) => sum + row.allocated, 0)).toBeCloseTo(5000, 2);
  });

  it('clears divisions sequentially by priorityRank in priority_waterfall mode', () => {
    const rows = previewTrancheSplit(makeCombinedInvoice(), '5000', 'priority_waterfall', {});
    const byId = new Map(rows.map((row) => [row.unitId, row]));

    expect(byId.get('u-acc')?.allocated).toBe(2000);
    expect(byId.get('u-bat')?.allocated).toBe(3000);
    expect(byId.get('u-panels')?.allocated).toBe(0);
  });

  it('previews lump-sum FIFO allocation across multiple open bills without float drift', () => {
    const inv1 = makeCombinedInvoice('inv-1', '2026-12-01');
    const inv2 = makeCombinedInvoice('inv-2', '2026-12-05');
    const rows = previewMultiInvoiceTranche([inv2, inv1], '20000', 'pro_rata');
    const byId = new Map(rows.map((row) => [row.unitId, row]));

    expect(byId.get('u-panels')?.allocated).toBe(10666.66);
    expect(byId.get('u-bat')?.allocated).toBe(6666.67);
    expect(byId.get('u-acc')?.allocated).toBe(2666.67);
  });

  it('uses exact remainingMinor strings to match server tie-breaking even at huge balances', () => {
    const hugeInv: InvoiceView = {
      ...makeCombinedInvoice('inv-huge'),
      unitSlices: [
        {
          businessUnitId: 'u-a', businessUnitName: 'A', priorityRank: 1,
          original: 90071992547409.92, credited: 0, paid: 0, remaining: 90071992547409.92,
          originalMinor: '9007199254740992', creditedMinor: '0', paidMinor: '0', remainingMinor: '9007199254740992',
        },
        {
          businessUnitId: 'u-b', businessUnitName: 'B', priorityRank: 2,
          original: Number('90071992547409.93'), credited: 0, paid: 0, remaining: Number('90071992547409.93'),
          originalMinor: '9007199254740993', creditedMinor: '0', paidMinor: '0', remainingMinor: '9007199254740993',
        },
      ],
    };
    const rows = previewTrancheSplit(hugeInv, '1.01', 'pro_rata', {});
    const byId = new Map(rows.map((row) => [row.unitId, row]));

    expect(byId.get('u-a')?.allocated).toBe(0.5);
    expect(byId.get('u-b')?.allocated).toBe(0.51);
  });
});
