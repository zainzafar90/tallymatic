import { describe, expect, it } from 'vitest';
import { creditLotUnit } from '../modules/sales/credit-lot-units.js';

const lot = {
  id: 'lot', serialNumber: null, lotCode: 'SC-1-LED-L2-1', sourceDocType: 'SC', sourceDocId: 'sc', productId: 'p',
};
const line = { creditNumber: 'SC-1', productCode: 'LED', serialNumber: null, lotIds: null, businessUnitId: 'A', lineNo: 1 };
const other = { ...line, businessUnitId: 'B', lineNo: 2 };

describe('Sales Credit Stock Lot attribution', () => {
  it('uses a recorded lot ID even after a label change and rejects unknown IDs', () => {
    const traced = [{ ...line, lotIds: ['lot'] }, { ...other, lotIds: ['other'] }];

    expect(creditLotUnit(lot, traced)).toBe('A');
    expect(creditLotUnit({ ...lot, id: 'missing' }, traced)).toBeUndefined();
    expect(creditLotUnit(lot, [...traced, { ...other, lotIds: ['lot'] }])).toBeUndefined();
  });

  it('recognizes an unambiguous legacy Business Unit, serialized unit or generated Stock Lot code', () => {
    expect(creditLotUnit(lot, [line])).toBe('A');
    expect(creditLotUnit({ ...lot, serialNumber: 'S1' }, [{ ...line, serialNumber: 'S1' }, other])).toBe('A');
    expect(creditLotUnit(lot, [line, other])).toBe('B');
    expect(creditLotUnit({ ...lot, lotCode: 'SC-1-LED-L1' }, [other, line])).toBe('A');
  });

  it('leaves ambiguous legacy lots unresolved', () => {
    for (const lotCode of ['other-LED-L2', 'SC-1-LED-L20', 'SC-1-LED-L2-tail', 'SC-1-LED']) {
      expect(creditLotUnit({ ...lot, lotCode }, [line, other])).toBeUndefined();
    }
  });
});
