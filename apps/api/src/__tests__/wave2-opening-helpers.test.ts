import { describe, expect, it } from 'vitest';
import { formatPartyVoucherDetails } from '../modules/ledger/party-voucher-label.helper.js';
import { parseCsvIsoDate } from '../modules/platform/csv-parser.helper.js';
import { validatePartyOpeningRows } from '../modules/platform/octal-party-opening-validate.helper.js';

describe('Wave 2 opening balance helpers', () => {
  it('parses ISO and Pakistan DD-MM-YYYY / DD/MM/YYYY CSV dates strictly', () => {
    expect(parseCsvIsoDate('2026-05-18')).toBe('2026-05-18');
    expect(parseCsvIsoDate('18-05-2026')).toBe('2026-05-18');
    expect(parseCsvIsoDate('18/05/2026')).toBe('2026-05-18');
    expect(parseCsvIsoDate('2026-02-30')).toBeNull();
    expect(parseCsvIsoDate('32-05-2026')).toBeNull();
    expect(parseCsvIsoDate('not-a-date')).toBeNull();
  });

  it('formats opening balance vouchers cleanly for both new and legacy rows', () => {
    expect(
      formatPartyVoucherDetails({
        voucherType: 'JN', voucherNo: 'OB-MAIN-2627-0001', reference: 'INV-9692',
        memo: 'Customer Opening Balance — Noori', reversalOfEntryId: null, sourceEntityType: 'opening_balance',
      })
    ).toBe('Opening Balance · INV-9692');

    expect(
      formatPartyVoucherDetails({
        voucherType: 'JN', voucherNo: 'OB-MAIN-2627-0002', reference: 'OB-MAIN-2627-0002',
        memo: 'Customer Opening Balance — Noori', reversalOfEntryId: null, sourceEntityType: 'opening_balance',
      })
    ).toBe('Opening Balance');

    expect(
      formatPartyVoucherDetails({
        voucherType: 'SI', voucherNo: 'OB-9692', reference: null,
        memo: null, reversalOfEntryId: null, sourceEntityType: null,
      })
    ).toBe('Opening Balance');

    expect(
      formatPartyVoucherDetails({
        voucherType: 'SI', voucherNo: 'SI-MAIN-2627-0001', reference: 'SO-2',
        memo: null, reversalOfEntryId: null, sourceEntityType: null,
      })
    ).toBe('Sale Invoice');
  });

  it('validates multiple bill-wise rows per party and rejects duplicates or post-cutover dates', () => {
    const unitByCode = new Map([['MOB', 'u-1']]);
    const partyByCode = new Map([['CUS-1', { id: 'c-1', accountNumber: 'CUS-1', businessName: 'Noori' }]]);

    const ok = validatePartyOpeningRows({
      side: 'customer',
      entryDate: '2026-07-01',
      defaultUnitId: 'u-1',
      unitByCode,
      partyByCode,
      existingKeys: new Set(),
      parsed: [
        { accountnumber: 'CUS-1', invoiceno: 'INV-1', invoicedate: '18-05-2026', duedate: '02-06-2026', amount: '1500' },
        { accountnumber: 'CUS-1', invoiceno: 'INV-2', invoicedate: '2026-06-10', duedate: '2026-06-25', amount: '2500' },
      ],
    });

    expect(ok.errors).toEqual([]);
    expect(ok.validRows).toHaveLength(2);
    expect(ok.validRows[0]?.docDate).toBe('2026-05-18');
    expect(ok.validRows[0]?.dueDate).toBe('2026-06-02');

    const bad = validatePartyOpeningRows({
      side: 'customer',
      entryDate: '2026-07-01',
      defaultUnitId: 'u-1',
      unitByCode,
      partyByCode,
      existingKeys: new Set(['ref::c-1::inv-old']),
      parsed: [
        { accountnumber: 'CUS-1', invoiceno: 'INV-OLD', invoicedate: '2026-06-01', amount: '500' },
        { accountnumber: 'CUS-1', invoiceno: 'INV-FUTURE', invoicedate: '2026-07-05', amount: '500' },
      ],
    });

    expect(bad.validRows).toHaveLength(0);
    expect(bad.errors).toHaveLength(2);
  });
});
