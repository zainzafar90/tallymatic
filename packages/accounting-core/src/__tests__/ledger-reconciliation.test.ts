import { describe, expect, it } from 'vitest';
import { minorToDecimalString, toMinor } from '@tallymatic/shared';
import {
  buildReversalEntry,
  calculateDocumentLine,
  computeProfitAndLoss,
  computeTrialBalance,
  validateAndBuildJournalEntry,
  type JournalEntryRecord,
  type LedgerAccount,
} from '../index.js';

const ACCOUNTS = new Map<string, LedgerAccount>([
  ['110101', { code: '110101', name: 'Accruals', category: 'liability' }],
  ['120101', { code: '120101', name: 'Trade Creditors', category: 'liability' }],
  ['120301', { code: '120301', name: 'General Sales Tax', category: 'liability' }],
  ['120401', { code: '120401', name: 'WHT Deductions', category: 'liability' }],
  ['230101', { code: '230101', name: 'Stock', category: 'asset' }],
  ['230201', { code: '230201', name: 'Debtors', category: 'asset' }],
  ['230901', { code: '230901', name: 'Cash on hand', category: 'asset' }],
  ['230902', { code: '230902', name: 'Current account 1', category: 'asset' }],
  ['310201', { code: '310201', name: 'General Reserves', category: 'equity' }],
  ['510201', { code: '510201', name: 'Supplies and materials', category: 'expense' }],
  ['711901', { code: '711901', name: 'Office Machine Maintenance', category: 'expense' }],
]);

describe('Ledger Core — 17-Event Double-Entry Reconciliation & Invariants', () => {
  it('reconciles all 17 live Octal posting events to exact PKR 365.40 closing Trial Balance', () => {
    const orgId = 'org-audit';
    const d = '2026-12-06';
    const je = (
      id: string,
      voucherType: JournalEntryRecord['voucherType'],
      voucherNo: string,
      lines: Array<[string, string, string]>
    ) =>
      validateAndBuildJournalEntry({
        id,
        organizationId: orgId,
        voucherType,
        voucherNo,
        entryDate: d,
        lines: lines.map(([accountCode, dr, cr]) => ({
          accountCode,
          debitBaseMinor: toMinor(dr),
          creditBaseMinor: toMinor(cr),
        })),
      });

    const entries: JournalEntryRecord[] = [
      je('e1', 'OS', '1', [['230101', '200.00', '0'], ['310201', '0', '200.00']]),
      je('e2', 'VI', '1', [['230101', '100.00', '0'], ['120301', '18.00', '0'], ['120101', '0', '118.00']]),
      je('e3', 'VC', '2', [['120101', '23.60', '0'], ['230101', '0', '20.00'], ['120301', '0', '3.60']]),
      je('e4', 'VP', '1', [['120101', '141.32', '0'], ['230901', '0', '140.00'], ['120401', '0', '1.32']]),
      je('e5', 'EP', '1', [['711901', '7.25', '0'], ['230901', '0', '7.25']]),
      je('e6', 'TRI', '1', [['230901', '9.50', '0'], ['230902', '0', '9.50']]),
      je('e7', 'ADI', '1', [['230101', '40.00', '0'], ['510201', '0', '40.00']]),
      je('e8', 'ADO', '2', [['510201', '20.00', '0'], ['230101', '0', '20.00']]),
      je('e9', 'SR', '1', [['230901', '15.00', '0'], ['230201', '0', '15.00']]),
      je('e10', 'JN', '1', [['711901', '3.75', '0'], ['110101', '0', '3.75']]),
      je('e11', 'RSR', '2', [['230201', '5.00', '0'], ['230901', '0', '5.00']]),
      je('e12', 'VI', '3', [['230101', '20.00', '0'], ['120101', '0', '20.00']]),
      je('e13', 'ADI', '3', [['230101', '160.00', '0'], ['510201', '0', '160.00']]),
      je('e14', 'ADO', '4', [['510201', '20.00', '0'], ['230101', '0', '20.00']]),
      je('e15', 'ADO', '5', [
        ['510201', '140.00', '0'], ['510201', '100.00', '0'], ['510201', '40.00', '0'],
        ['510201', '20.00', '0'], ['510201', '40.00', '0'],
        ['230101', '0', '140.00'], ['230101', '0', '100.00'], ['230101', '0', '40.00'],
        ['230101', '0', '20.00'], ['230101', '0', '40.00'],
      ]),
      je('e16', 'VI', '4', [['230101', '40.00', '0'], ['120101', '0', '40.00']]),
      je('e17', 'VP', '3', [['120101', '2.50', '0'], ['230902', '0', '2.50']]),
    ];

    const tb = computeTrialBalance(entries, ACCOUNTS);
    expect(tb.isBalanced).toBe(true);
    expect(minorToDecimalString(tb.totalClosingDebitMinor)).toBe('365.40');
    expect(minorToDecimalString(tb.totalClosingCreditMinor)).toBe('365.40');

    const byCode = new Map(tb.rows.map((r) => [r.accountCode, r]));
    expect(minorToDecimalString(byCode.get('230101')?.netDebitMinor ?? 0n)).toBe('160.00');
    expect(minorToDecimalString(byCode.get('120101')?.netCreditMinor ?? 0n)).toBe('10.58');
    expect(minorToDecimalString(byCode.get('230902')?.netCreditMinor ?? 0n)).toBe('12.00');
    expect(minorToDecimalString(byCode.get('230201')?.netCreditMinor ?? 0n)).toBe('10.00');
    expect(minorToDecimalString(byCode.get('120401')?.netCreditMinor ?? 0n)).toBe('1.32');

    const accrualPnl = computeProfitAndLoss(entries, ACCOUNTS, { basis: 'accrual' });
    const cashPnl = computeProfitAndLoss(entries, ACCOUNTS, { basis: 'cash' });
    expect(minorToDecimalString(accrualPnl.operatingExpensesMinor)).toBe('11.00');
    expect(minorToDecimalString(cashPnl.operatingExpensesMinor)).toBe('7.25');
  });

  it('rejects unbalanced journals, enforces lock dates, and creates exact immutable reversals', () => {
    expect(() =>
      validateAndBuildJournalEntry({
        id: 'bad',
        organizationId: 'o1',
        voucherType: 'JN',
        voucherNo: '1',
        entryDate: '2026-12-06',
        lines: [
          { accountCode: '711901', debitBaseMinor: 1000n, creditBaseMinor: 0n },
          { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 999n },
        ],
      })
    ).toThrow(/Unbalanced journal/);

    expect(() =>
      validateAndBuildJournalEntry(
        {
          id: 'locked',
          organizationId: 'o1',
          voucherType: 'JN',
          voucherNo: '2',
          entryDate: '2026-11-30',
          lines: [
            { accountCode: '711901', debitBaseMinor: 100n, creditBaseMinor: 0n },
            { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 100n },
          ],
        },
        { mode: 'fixed_date', fixedLockDate: '2026-11-30' },
        '2026-12-06'
      )
    ).toThrow(/locked/);

    const orig = validateAndBuildJournalEntry({
      id: 'orig-1',
      organizationId: 'o1',
      voucherType: 'EP',
      voucherNo: '10',
      entryDate: '2026-12-06',
      lines: [
        { accountCode: '711901', debitBaseMinor: 5000n, creditBaseMinor: 0n },
        { accountCode: '230901', debitBaseMinor: 0n, creditBaseMinor: 5000n },
      ],
    });
    const rev = buildReversalEntry(orig, 'rev-1', '10-REV', '2026-12-06', 'u1', 'Wrong amount');
    const tb = computeTrialBalance([orig, rev], ACCOUNTS);
    expect(tb.totalClosingDebitMinor).toBe(0n);
    expect(tb.totalClosingCreditMinor).toBe(0n);
  });

  it('matches Codex live pricing precedence and eliminates Octal negative-quantity sign bug', () => {
    const q1 = calculateDocumentLine({ qty: 1, unitPriceMinor: toMinor('100.00'), itemDiscountBps: 700, customerDiscountBps: 0, taxRateBps: 1800 });
    expect(minorToDecimalString(q1.netTotalMinor)).toBe('109.74');

    const q2 = calculateDocumentLine({ qty: 1, unitPriceMinor: toMinor('100.00'), itemDiscountBps: 700, customerDiscountBps: 1200, taxRateBps: 1800 });
    expect(minorToDecimalString(q2.netTotalMinor)).toBe('103.84');
    expect(q2.discountSource).toBe('customer_override');

    const q3 = calculateDocumentLine({ qty: 1, unitPriceMinor: toMinor('100.00'), itemDiscountBps: 700, customerDiscountBps: 300, taxRateBps: 1800 });
    expect(minorToDecimalString(q3.netTotalMinor)).toBe('114.46');

    /* AUDIT-SI-01: 2x100 - 10% + 18% GST */
    const si = calculateDocumentLine({
      qty: 2,
      unitPriceMinor: toMinor('100.00'),
      itemDiscountBps: 0,
      customerDiscountBps: 0,
      explicitLineDiscountBps: 1000,
      taxRateBps: 1800,
      commissionRateBps: 300,
      commissionTaxBasis: 'ex_tax',
    });
    expect(minorToDecimalString(si.netTotalMinor)).toBe('212.40');
    expect(minorToDecimalString(si.commissionMinor)).toBe('5.40');

    /* Explicit minor-unit discount preserves exact paisa math and rejects over-discount */
    const flatDisc = calculateDocumentLine({
      qty: 2,
      unitPriceMinor: toMinor('150.00'),
      itemDiscountBps: 0,
      customerDiscountBps: 0,
      explicitDiscountMinor: toMinor('50.00'),
      taxRateBps: 0,
    });
    expect(minorToDecimalString(flatDisc.discountMinor)).toBe('50.00');
    expect(minorToDecimalString(flatDisc.netTotalMinor)).toBe('250.00');
    expect(() =>
      calculateDocumentLine({
        qty: 1,
        unitPriceMinor: toMinor('100.00'),
        itemDiscountBps: 0,
        customerDiscountBps: 0,
        explicitDiscountMinor: toMinor('120.00'),
        taxRateBps: 0,
      })
    ).toThrow(/between 0 and gross/);

    /* Negative quantity must throw */
    expect(() =>
      calculateDocumentLine({
        qty: -2,
        unitPriceMinor: toMinor('100.00'),
        itemDiscountBps: 0,
        customerDiscountBps: 0,
        taxRateBps: 1800,
      })
    ).toThrow(/strictly positive/);
  });
});
